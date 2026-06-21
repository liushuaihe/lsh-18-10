import { create } from 'zustand';
import {
  Device,
  DeviceStatus,
  TempSensor,
  Alert,
  ToggleResult,
  TracePath,
  SafetyZone,
  ZoneStatus,
} from '../types';
import { MOCK_DEVICES, MOCK_SENSORS, MOCK_SAFETY_ZONES } from '../data/mockData';
import {
  canDeviceStart,
  getDependencyOrder,
  getAllDownstreamRecursive,
  buildTracePath,
} from '../engine/dependencyEngine';
import { applyTransition, isDeviceRunning } from '../engine/stateMachine';
import { recomputeAllThresholds, evaluateAlertLevel } from '../engine/thresholdEngine';
import { checkAndTriggerFuse, createTemperatureAlert } from '../engine/fuseEngine';

interface MonitorStore {
  devices: Record<string, Device>;
  sensors: Record<string, TempSensor>;
  alerts: Alert[];
  globalFuseActive: boolean;
  fuseReason?: string;
  fuseTimestamp?: number;
  tracePath: TracePath | null;
  visualFlash: 'fault' | 'fuse' | 'fence' | null;
  safetyZones: Record<string, SafetyZone>;

  toggleDevice: (deviceId: string) => ToggleResult;
  startDependencyChain: (deviceId: string) => ToggleResult;
  simulateFault: (deviceId: string, faultCode: string) => void;
  simulateSpike: (deviceId: string, targetTemp: number) => void;
  acknowledgeAlert: (alertId: string) => void;
  resetFuse: () => void;
  forceShutdownAll: () => void;
  clearTracePath: () => void;
  setVisualFlash: (v: 'fault' | 'fuse' | 'fence' | null) => void;
  tickTemperature: () => void;
  updateSensorTemp: (sensorId: string, temp: number) => void;

  simulatePersonEnter: (zoneId: string, count?: number) => void;
  simulatePersonLeave: (zoneId: string, count?: number) => void;
  triggerZoneFence: (zoneId: string) => void;
  releaseZoneFence: (zoneId: string) => void;
  startAcceptanceTest: (zoneId: string) => void;
  confirmAcceptanceStep: (zoneId: string) => void;
  toggleFenceArmed: (zoneId: string) => void;
}

export const useMonitorStore = create<MonitorStore>((set, get) => ({
  devices: { ...MOCK_DEVICES },
  sensors: { ...MOCK_SENSORS },
  alerts: [],
  globalFuseActive: false,
  tracePath: null,
  visualFlash: null,
  safetyZones: { ...MOCK_SAFETY_ZONES },

  toggleDevice: (deviceId: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return { success: false, message: '设备不存在' };

    if (state.globalFuseActive) {
      return { success: false, message: '全局熔断激活，无法操作设备' };
    }

    if (isDeviceRunning(device.status) || device.status === DeviceStatus.STANDBY) {
      const downstream = getAllDownstreamRecursive(deviceId, state.devices);
      const stillRunning = downstream.filter(id => isDeviceRunning(state.devices[id].status));
      if (stillRunning.length > 0) {
        return {
          success: false,
          message: `存在下游设备仍在运行，请先关闭: ${stillRunning.map(id => state.devices[id]?.name).join('、')}`,
          blockedDependencies: stillRunning,
        };
      }

      const transitioned = applyTransition(device, { type: 'TURN_OFF' });
      if (!transitioned) return { success: false, message: '状态转换失败' };

      set(() => {
        let newDevices = { ...state.devices, [deviceId]: transitioned };
        let newSensors = recomputeAllThresholds(newDevices, state.sensors);
        if (newSensors[device.tempSensorId]) {
          newSensors = {
            ...newSensors,
            [device.tempSensorId]: {
              ...newSensors[device.tempSensorId],
              currentTemp: newSensors[device.tempSensorId].baseTemp,
              alertLevel: 'normal',
            },
          };
        }
        return { devices: newDevices, sensors: newSensors };
      });
      return { success: true };
    }

    const check = canDeviceStart(device, state.devices);
    if (!check.canStart) {
      const missingNames = check.missingDeps.map(id => state.devices[id]?.name || id).join('、');
      return {
        success: false,
        message: `依赖设备未就绪: ${missingNames}`,
        blockedDependencies: check.missingDeps,
      };
    }

    const transitioned = applyTransition(device, { type: 'TURN_ON' });
    if (!transitioned) return { success: false, message: '状态转换失败' };

    set(() => {
      let newDevices = { ...state.devices, [deviceId]: transitioned };
      const newSensors = recomputeAllThresholds(newDevices, state.sensors);
      return { devices: newDevices, sensors: newSensors };
    });

    setTimeout(() => {
      const s = get();
      const dev = s.devices[deviceId];
      if (dev && dev.status === DeviceStatus.STANDBY) {
        const selfChecked = applyTransition(dev, { type: 'SELF_CHECK_DONE' });
        if (selfChecked) {
          set(prev => {
            const nd = { ...prev.devices, [deviceId]: selfChecked };
            const ns = recomputeAllThresholds(nd, prev.sensors);
            return { devices: nd, sensors: ns };
          });
        }
      }
    }, 600 + Math.random() * 400);

    return { success: true };
  },

  startDependencyChain: (deviceId: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return { success: false, message: '设备不存在' };

    if (state.globalFuseActive) {
      return { success: false, message: '全局熔断激活，无法操作设备' };
    }

    const order = getDependencyOrder(deviceId, state.devices);
    const failedOn: string[] = [];

    for (const id of order) {
      if (id === deviceId && isDeviceRunning(state.devices[id].status)) continue;
      const result = get().toggleDevice(id);
      if (!result.success) {
        failedOn.push(`${state.devices[id]?.name || id}: ${result.message}`);
      }
    }

    return {
      success: failedOn.length === 0,
      message: failedOn.length > 0 ? `部分设备启动失败: ${failedOn.join('; ')}` : '依赖链启动完成',
    };
  },

  simulateFault: (deviceId: string, faultCode: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return;

    const transitioned = applyTransition(device, { type: 'FAULT', faultCode });
    if (!transitioned) return;

    let newDevices = { ...state.devices, [deviceId]: transitioned };
    const downstream = getAllDownstreamRecursive(deviceId, state.devices);

    for (const dId of downstream) {
      const dev = newDevices[dId];
      if (!dev) continue;
      if (dev.status !== DeviceStatus.OFF && dev.status !== DeviceStatus.FAULT && dev.status !== DeviceStatus.FUSED) {
        const blocked = applyTransition(dev, {
          type: 'BLOCK',
          reason: `上游设备 [${device.name}] 故障 (${faultCode})`,
        });
        if (blocked) newDevices[dId] = blocked;
      }
    }

    let newSensors = recomputeAllThresholds(newDevices, state.sensors);
    for (const dId of [deviceId, ...downstream]) {
      const dev = newDevices[dId];
      if (dev && newSensors[dev.tempSensorId]) {
        newSensors = {
          ...newSensors,
          [dev.tempSensorId]: {
            ...newSensors[dev.tempSensorId],
            alertLevel: 'critical',
            currentTemp: Math.min(
              newSensors[dev.tempSensorId].currentTemp + 5,
              newSensors[dev.tempSensorId].fuseThreshold + 2
            ),
          },
        };
      }
    }

    const trace = buildTracePath(deviceId, newDevices);
    const now = Date.now();
    const newAlerts = [...state.alerts];
    newAlerts.unshift({
      id: `FAULT-${now}-${deviceId}`,
      timestamp: now,
      deviceId,
      sensorId: device.tempSensorId,
      level: 'critical',
      message: `🔴 [${device.name}] 硬件故障: 代码 ${faultCode}`,
      acknowledged: false,
    });

    set({
      devices: newDevices,
      sensors: newSensors,
      alerts: newAlerts.slice(0, 100),
      tracePath: trace,
      visualFlash: 'fault',
    });

    setTimeout(() => get().setVisualFlash(null), 1200);
  },

  simulateSpike: (deviceId: string, targetTemp: number) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return;
    const sensor = state.sensors[device.tempSensorId];
    if (!sensor) return;
    get().updateSensorTemp(sensor.id, targetTemp);
  },

  acknowledgeAlert: (alertId: string) => {
    set(prev => ({
      alerts: prev.alerts.map(a => (a.id === alertId ? { ...a, acknowledged: true } : a)),
    }));
  },

  resetFuse: () => {
    const state = get();
    if (!state.globalFuseActive) return;

    const newDevices: Record<string, Device> = {};
    for (const [id, dev] of Object.entries(state.devices)) {
      if (dev.status === DeviceStatus.FUSED) {
        const reset = applyTransition(dev, { type: 'RESET_FAULT' });
        newDevices[id] = reset || dev;
      } else if (dev.status === DeviceStatus.BLOCKED) {
        const unblocked = applyTransition(dev, { type: 'UNBLOCK' });
        newDevices[id] = unblocked || dev;
      } else {
        newDevices[id] = dev;
      }
    }

    const newSensors: Record<string, TempSensor> = {};
    for (const [id, s] of Object.entries(state.sensors)) {
      newSensors[id] = {
        ...s,
        currentTemp: s.baseTemp,
        alertLevel: 'normal',
        tempHistory: [],
      };
    }

    set({
      devices: newDevices,
      sensors: recomputeAllThresholds(newDevices, newSensors),
      globalFuseActive: false,
      fuseReason: undefined,
      fuseTimestamp: undefined,
      tracePath: null,
    });
  },

  forceShutdownAll: () => {
    const state = get();
    const newDevices: Record<string, Device> = {};
    for (const [id, dev] of Object.entries(state.devices)) {
      if (dev.status !== DeviceStatus.OFF && dev.status !== DeviceStatus.FAULT && dev.status !== DeviceStatus.FUSED) {
        const off = applyTransition(dev, { type: 'TURN_OFF' });
        newDevices[id] = off || dev;
      } else {
        newDevices[id] = dev;
      }
    }
    const newSensors: Record<string, TempSensor> = {};
    for (const [id, s] of Object.entries(state.sensors)) {
      newSensors[id] = {
        ...s,
        currentTemp: s.baseTemp,
        alertLevel: 'normal',
        tempHistory: [],
      };
    }
    set({
      devices: newDevices,
      sensors: recomputeAllThresholds(newDevices, newSensors),
      globalFuseActive: false,
      fuseReason: undefined,
    });
  },

  clearTracePath: () => set({ tracePath: null }),
  setVisualFlash: (v) => set({ visualFlash: v }),

  tickTemperature: () => {
    const state = get();
    const now = Date.now();
    let newSensors: Record<string, TempSensor> = { ...state.sensors };
    let newAlerts = [...state.alerts];
    let newDevices = { ...state.devices };

    for (const sensor of Object.values(state.sensors)) {
      const dev = state.devices[sensor.deviceId];
      if (!dev) continue;

      let target = sensor.baseTemp;
      let drift = 0;

      if (dev.status === DeviceStatus.STANDBY) {
        target = sensor.targetTemp * 0.5 + sensor.baseTemp * 0.5;
        drift = (Math.random() - 0.45) * 0.8;
      } else if (dev.status === DeviceStatus.ON || dev.status === DeviceStatus.WARNING) {
        target = sensor.targetTemp;
        drift = (Math.random() - 0.45) * 1.8;
        if (dev.isCore) drift += (Math.random() * 0.6);
      } else {
        target = sensor.baseTemp;
        drift = (Math.random() - 0.5) * 0.3;
      }

      const diff = target - sensor.currentTemp;
      const nextVal = sensor.currentTemp + diff * 0.05 + drift;

      const hist = [...sensor.tempHistory, { t: now, v: nextVal }];
      while (hist.length > 0 && now - hist[0].t > 60 * 1000) hist.shift();

      newSensors[sensor.id] = {
        ...newSensors[sensor.id],
        currentTemp: nextVal,
        tempHistory: hist,
      };
    }

    for (const sid of Object.keys(newSensors)) {
      const s = newSensors[sid];
      const dev = newDevices[s.deviceId];
      if (!dev) continue;

      const level = evaluateAlertLevel(s.currentTemp, s);
      newSensors[sid] = { ...s, alertLevel: level };

      if (dev.status === DeviceStatus.ON && level === 'warning') {
        const warned = applyTransition(dev, { type: 'TEMP_WARNING' });
        if (warned) newDevices[s.deviceId] = warned;
        const alert = createTemperatureAlert(dev, s, 'warning', now);
        if (alert && !newAlerts.some(a => a.sensorId === sid && a.level === 'warning' && (now - a.timestamp) < 5000)) {
          newAlerts.unshift(alert);
        }
      } else if (dev.status === DeviceStatus.WARNING && level === 'normal') {
        const back = applyTransition(dev, { type: 'TEMP_NORMAL' });
        if (back) newDevices[s.deviceId] = back;
      } else if (level === 'critical') {
        const dev2 = newDevices[s.deviceId];
        if (dev2 && dev2.status !== DeviceStatus.FAULT && dev2.status !== DeviceStatus.FUSED) {
          const crit = applyTransition(dev2, { type: 'FAULT', faultCode: 'TEMP-CRIT' });
          if (crit) {
            newDevices[s.deviceId] = crit;
            const downstream = getAllDownstreamRecursive(s.deviceId, newDevices);
            for (const dId of downstream) {
              const dd = newDevices[dId];
              if (dd && dd.status !== DeviceStatus.OFF && dd.status !== DeviceStatus.FAULT && dd.status !== DeviceStatus.FUSED) {
                const blocked = applyTransition(dd, { type: 'BLOCK', reason: `上游温度严重告警` });
                if (blocked) newDevices[dId] = blocked;
              }
            }
          }
        }
        const alert = createTemperatureAlert(dev, s, 'critical', now);
        if (alert && !newAlerts.some(a => a.sensorId === sid && a.level === 'critical' && (now - a.timestamp) < 3000)) {
          newAlerts.unshift(alert);
        }
      }
    }

    newSensors = recomputeAllThresholds(newDevices, newSensors);

    const fuseResult = checkAndTriggerFuse(newDevices, newSensors, newAlerts, now);
    if (fuseResult.globalFuseActive && !state.globalFuseActive) {
      setTimeout(() => get().setVisualFlash('fuse'), 0);
      setTimeout(() => get().setVisualFlash(null), 1500);
    }

    set({
      devices: fuseResult.devices,
      sensors: fuseResult.sensors,
      alerts: fuseResult.alerts.slice(0, 100),
      globalFuseActive: fuseResult.globalFuseActive,
      fuseReason: fuseResult.fuseReason,
      fuseTimestamp: fuseResult.fuseTimestamp,
    });
  },

  updateSensorTemp: (sensorId: string, temp: number) => {
    const state = get();
    const sensor = state.sensors[sensorId];
    if (!sensor) return;
    const now = Date.now();
    const hist = [...sensor.tempHistory, { t: now, v: temp }];
    while (hist.length > 0 && now - hist[0].t > 60 * 1000) hist.shift();
    set(prev => ({
      sensors: {
        ...prev.sensors,
        [sensorId]: { ...prev.sensors[sensorId], currentTemp: temp, tempHistory: hist },
      },
    }));
    setTimeout(() => get().tickTemperature(), 0);
  },

  simulatePersonEnter: (zoneId: string, count = 1) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone) return;
    const now = Date.now();
    const newCount = zone.personCount + count;
    let newStatus = zone.status;
    if (!zone.fenceArmed) {
      newStatus = ZoneStatus.SAFE;
    } else if (newCount > zone.maxPersons) {
      newStatus = ZoneStatus.INTRUSION;
    } else if (newCount > 0 && zone.maxPersons === 0) {
      newStatus = ZoneStatus.INTRUSION;
    } else if (newCount > 0) {
      newStatus = ZoneStatus.WARNING;
    } else {
      newStatus = ZoneStatus.SAFE;
    }

    const updatedZone: SafetyZone = {
      ...zone,
      personCount: newCount,
      status: newStatus,
      lastIntrusionTime: newStatus === ZoneStatus.INTRUSION ? now : zone.lastIntrusionTime,
    };

    let newDevices = { ...state.devices };
    let newAlerts = [...state.alerts];

    if (newStatus === ZoneStatus.INTRUSION && zone.fenceArmed) {
      for (const devId of zone.linkedDeviceIds) {
        const dev = newDevices[devId];
        if (dev) {
          const locked = applyTransition(dev, {
            type: 'FENCE_TRIGGER',
            reason: `安全围栏 [${zone.name}] 检测到人员闯入 (${newCount}人)`,
          });
          if (locked) newDevices[devId] = locked;
        }
      }
      newAlerts.unshift({
        id: `FENCE-${now}-${zoneId}`,
        timestamp: now,
        deviceId: zone.linkedDeviceIds[0] || '',
        sensorId: '',
        level: 'critical',
        message: `🚨 [${zone.name}] 检测到人员闯入，已触发联锁停机！`,
        acknowledged: false,
      });
      setTimeout(() => get().setVisualFlash('fence'), 0);
      setTimeout(() => get().setVisualFlash(null), 1200);
    } else if (newStatus === ZoneStatus.WARNING) {
      newAlerts.unshift({
        id: `FENCE-WARN-${now}-${zoneId}`,
        timestamp: now,
        deviceId: zone.linkedDeviceIds[0] || '',
        sensorId: '',
        level: 'warning',
        message: `⚠️ [${zone.name}] 区域内检测到人员 (${newCount}人)`,
        acknowledged: false,
      });
    }

    set({
      safetyZones: { ...state.safetyZones, [zoneId]: updatedZone },
      devices: newDevices,
      alerts: newAlerts.slice(0, 100),
    });
  },

  simulatePersonLeave: (zoneId: string, count = 1) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone) return;
    const newCount = Math.max(0, zone.personCount - count);
    let newStatus = zone.status;
    if (newCount === 0) {
      newStatus = ZoneStatus.SAFE;
    } else if (newCount <= zone.maxPersons && zone.maxPersons > 0) {
      newStatus = ZoneStatus.WARNING;
    }

    set({
      safetyZones: {
        ...state.safetyZones,
        [zoneId]: { ...zone, personCount: newCount, status: newStatus },
      },
    });
  },

  triggerZoneFence: (zoneId: string) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone || !zone.fenceArmed) return;
    const now = Date.now();

    let newDevices = { ...state.devices };
    for (const devId of zone.linkedDeviceIds) {
      const dev = newDevices[devId];
      if (dev) {
        const locked = applyTransition(dev, {
          type: 'FENCE_TRIGGER',
          reason: `安全围栏 [${zone.name}] 手动触发联锁`,
        });
        if (locked) newDevices[devId] = locked;
      }
    }

    const newAlerts = [...state.alerts];
    newAlerts.unshift({
      id: `FENCE-MANUAL-${now}-${zoneId}`,
      timestamp: now,
      deviceId: zone.linkedDeviceIds[0] || '',
      sensorId: '',
      level: 'critical',
      message: `🚨 [${zone.name}] 手动触发安全围栏联锁！`,
      acknowledged: false,
    });

    set({
      safetyZones: {
        ...state.safetyZones,
        [zoneId]: { ...zone, status: ZoneStatus.INTRUSION, lastIntrusionTime: now },
      },
      devices: newDevices,
      alerts: newAlerts.slice(0, 100),
    });
    setTimeout(() => get().setVisualFlash('fence'), 0);
    setTimeout(() => get().setVisualFlash(null), 1200);
  },

  releaseZoneFence: (zoneId: string) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone) return;

    let newDevices = { ...state.devices };
    for (const devId of zone.linkedDeviceIds) {
      const dev = newDevices[devId];
      if (dev && dev.status === DeviceStatus.FENCE_LOCKED) {
        const released = applyTransition(dev, { type: 'FENCE_RELEASE' });
        if (released) newDevices[devId] = released;
      }
    }

    let newStatus = zone.status;
    if (zone.personCount === 0) {
      newStatus = ZoneStatus.SAFE;
    } else if (zone.personCount <= zone.maxPersons && zone.maxPersons > 0) {
      newStatus = ZoneStatus.WARNING;
    }

    set({
      safetyZones: {
        ...state.safetyZones,
        [zoneId]: { ...zone, status: newStatus },
      },
      devices: newDevices,
    });
  },

  startAcceptanceTest: (zoneId: string) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone) return;
    set({
      safetyZones: {
        ...state.safetyZones,
        [zoneId]: { ...zone, status: ZoneStatus.ACCEPTING, acceptCount: 0 },
      },
    });
  },

  confirmAcceptanceStep: (zoneId: string) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone || zone.status !== ZoneStatus.ACCEPTING) return;

    const newCount = zone.acceptCount + 1;
    if (newCount >= 3) {
      const now = Date.now();
      const newAlerts = [...state.alerts];
      newAlerts.unshift({
        id: `FENCE-ACC-${now}-${zoneId}`,
        timestamp: now,
        deviceId: zone.linkedDeviceIds[0] || '',
        sensorId: '',
        level: 'warning',
        message: `✅ [${zone.name}] 安全围栏验收通过！`,
        acknowledged: false,
      });
      set({
        safetyZones: {
          ...state.safetyZones,
          [zoneId]: {
            ...zone,
            status: ZoneStatus.ACCEPTED,
            acceptCount: newCount,
          },
        },
        alerts: newAlerts.slice(0, 100),
      });
      setTimeout(() => {
        const s = get();
        const z = s.safetyZones[zoneId];
        if (z && z.status === ZoneStatus.ACCEPTED) {
          set({
            safetyZones: {
              ...s.safetyZones,
              [zoneId]: { ...z, status: ZoneStatus.SAFE },
            },
          });
        }
      }, 3000);
    } else {
      set({
        safetyZones: {
          ...state.safetyZones,
          [zoneId]: { ...zone, acceptCount: newCount },
        },
      });
    }
  },

  toggleFenceArmed: (zoneId: string) => {
    const state = get();
    const zone = state.safetyZones[zoneId];
    if (!zone) return;
    set({
      safetyZones: {
        ...state.safetyZones,
        [zoneId]: {
          ...zone,
          fenceArmed: !zone.fenceArmed,
          status: !zone.fenceArmed && zone.personCount > zone.maxPersons ? ZoneStatus.INTRUSION : zone.status,
        },
      },
    });
  },
}));
