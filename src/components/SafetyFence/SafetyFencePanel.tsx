import React from 'react';
import {
  Shield, ShieldAlert, ShieldCheck, Users, UserMinus, UserPlus,
  Lock, Unlock, Play, CheckCircle, AlertTriangle, Activity,
  Zap, Target,
} from 'lucide-react';
import { useMonitorStore } from '../../store/useMonitorStore';
import { SafetyZone, ZoneStatus, ZONE_STATUS_COLORS, ZONE_STATUS_LABELS } from '../../types';

const ACCEPTANCE_STEPS = [
  '围栏布防检测',
  '人员闯入响应',
  '联动停机验证',
];

export const SafetyFencePanel: React.FC = () => {
  const {
    safetyZones,
    devices,
    visualFlash,
    simulatePersonEnter,
    simulatePersonLeave,
    triggerZoneFence,
    releaseZoneFence,
    startAcceptanceTest,
    confirmAcceptanceStep,
    toggleFenceArmed,
  } = useMonitorStore();

  const zoneList = Object.values(safetyZones);
  const totalLinkedDevices = zoneList.reduce((acc, z) => acc + z.linkedDeviceIds.length, 0);
  const intrusionZones = zoneList.filter(z => z.status === ZoneStatus.INTRUSION).length;

  return (
    <div className={`rounded-lg border border-cyber-line bg-cyber-panel/70 p-3 relative overflow-hidden hud-corner
      ${visualFlash === 'fence' ? 'flash-fence' : ''}
    `}>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Shield size={16} className="text-purple-400" />
          <h2 className="font-orbitron text-xs tracking-[0.15em] text-purple-300 neon-text-cyan">
            安全围栏监控
          </h2>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          <span className="px-2 py-1 rounded bg-emerald-900/30 text-emerald-400 border border-emerald-500/40">
            {zoneList.length} ZONES
          </span>
          <span className="px-2 py-1 rounded bg-purple-900/30 text-purple-300 border border-purple-500/40">
            {totalLinkedDevices} DEV
          </span>
          {intrusionZones > 0 && (
            <span className="px-2 py-1 rounded bg-rose-900/40 text-rose-300 border border-rose-500/60 animate-blink-led">
              {intrusionZones} ALERT
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2.5 max-h-[340px] overflow-y-auto pr-1">
        {zoneList.map(zone => (
          <ZoneCard
            key={zone.id}
            zone={zone}
            linkedDevices={zone.linkedDeviceIds.map(id => devices[id]).filter(Boolean)}
            onPersonEnter={() => simulatePersonEnter(zone.id)}
            onPersonLeave={() => simulatePersonLeave(zone.id)}
            onTrigger={() => triggerZoneFence(zone.id)}
            onRelease={() => releaseZoneFence(zone.id)}
            onStartAccept={() => startAcceptanceTest(zone.id)}
            onConfirmStep={() => confirmAcceptanceStep(zone.id)}
            onToggleArmed={() => toggleFenceArmed(zone.id)}
          />
        ))}
      </div>
    </div>
  );
};

interface ZoneCardProps {
  zone: SafetyZone;
  linkedDevices: Array<{ id: string; name: string; status: string }>;
  onPersonEnter: () => void;
  onPersonLeave: () => void;
  onTrigger: () => void;
  onRelease: () => void;
  onStartAccept: () => void;
  onConfirmStep: () => void;
  onToggleArmed: () => void;
}

const ZoneCard: React.FC<ZoneCardProps> = ({
  zone,
  linkedDevices,
  onPersonEnter,
  onPersonLeave,
  onTrigger,
  onRelease,
  onStartAccept,
  onConfirmStep,
  onToggleArmed,
}) => {
  const colors = ZONE_STATUS_COLORS[zone.status];
  const isIntrusion = zone.status === ZoneStatus.INTRUSION;
  const isAccepting = zone.status === ZoneStatus.ACCEPTING;
  const isAccepted = zone.status === ZoneStatus.ACCEPTED;

  const StatusIcon = () => {
    if (isIntrusion) return <ShieldAlert size={14} />;
    if (isAccepted || zone.status === ZoneStatus.SAFE) return <ShieldCheck size={14} />;
    return <Shield size={14} />;
  };

  return (
    <div className={`relative rounded-lg border ${colors.border} ${colors.bg} p-2.5 transition-all
      ${isIntrusion ? 'shadow-neon-red animate-pulse-led' : ''}
      ${isAccepting ? 'shadow-neon-cyan' : ''}
      ${isAccepted ? 'shadow-neon-green' : ''}
    `}>
      {isIntrusion && (
        <>
          <div className="fence-pulse-ring" style={{ top: '50%', left: '20px', width: '20px', height: '20px', marginTop: '-10px', marginLeft: '-10px' }} />
          <div className="fence-pulse-ring" style={{ top: '50%', left: '20px', width: '20px', height: '20px', marginTop: '-10px', marginLeft: '-10px', animationDelay: '0.4s' }} />
        </>
      )}

      <div className="flex items-start justify-between gap-2 relative z-10">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={`flex items-center gap-1 ${colors.text}`}>
              <span className={`w-2 h-2 rounded-full ${colors.dot} ${isIntrusion ? 'animate-blink-led' : ''}`} />
              <StatusIcon />
            </span>
            <span className={`text-xs font-mono tracking-wider ${colors.text}`}>
              {zone.id}
            </span>
            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${colors.bg} ${colors.border} ${colors.text}`}>
              {ZONE_STATUS_LABELS[zone.status]}
            </span>
            {zone.fenceArmed ? (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-900/30 text-emerald-400 border border-emerald-500/40 flex items-center gap-0.5">
                <Lock size={9} /> ARMED
              </span>
            ) : (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/50 text-slate-400 border border-slate-600/50 flex items-center gap-0.5">
                <Unlock size={9} /> DISARMED
              </span>
            )}
          </div>

          <div className="text-sm font-medium text-slate-200 mb-1">
            {zone.name}
          </div>
          <div className="text-[10px] font-mono text-slate-500 mb-2">
            {zone.description}
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="flex items-center gap-1 text-slate-400">
              <Users size={11} />
              <span className={zone.personCount > zone.maxPersons ? 'text-rose-400 font-bold' : 'text-slate-300'}>
                {zone.personCount}
              </span>
              <span className="text-slate-600">/ {zone.maxPersons} 人</span>
            </span>
            <span className="flex items-center gap-1 text-slate-400">
              <Zap size={11} />
              {linkedDevices.length} 台设备
            </span>
            {zone.lastIntrusionTime && (
              <span className="flex items-center gap-1 text-rose-400">
                <AlertTriangle size={11} />
                {new Date(zone.lastIntrusionTime).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
            )}
          </div>

          {isAccepting && (
            <div className="mt-2 flex items-center gap-1.5">
              {ACCEPTANCE_STEPS.map((step, idx) => (
                <div
                  key={step}
                  className={`flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border
                    ${idx < zone.acceptCount
                      ? 'bg-emerald-900/40 text-emerald-300 border-emerald-500/50'
                      : idx === zone.acceptCount
                        ? 'bg-cyan-900/40 text-cyan-300 border-cyan-500/50 animate-pulse'
                        : 'bg-slate-800/40 text-slate-500 border-slate-600/40'
                    }`}
                >
                  {idx < zone.acceptCount ? <CheckCircle size={9} /> : <Target size={9} />}
                  {step}
                </div>
              ))}
            </div>
          )}

          {linkedDevices.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {linkedDevices.map(d => (
                <span
                  key={d.id}
                  className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800/60 text-slate-400 border border-slate-600/40"
                >
                  {d.id}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          {!isAccepting && !isAccepted && (
            <>
              <div className="flex items-center gap-1">
                <button
                  onClick={onPersonEnter}
                  className="flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono
                    bg-amber-900/30 text-amber-400 border border-amber-500/50
                    hover:bg-amber-900/50 hover:shadow-neon-amber transition-all"
                  title="模拟人员进入"
                >
                  <UserPlus size={12} />
                </button>
                <button
                  onClick={onPersonLeave}
                  className="flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono
                    bg-slate-800/50 text-slate-400 border border-slate-600/50
                    hover:bg-slate-700/60 hover:text-slate-200 transition-all"
                  title="模拟人员离开"
                >
                  <UserMinus size={12} />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={onTrigger}
                  disabled={!zone.fenceArmed}
                  className={`flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono transition-all
                    ${zone.fenceArmed
                      ? 'bg-rose-900/40 text-rose-400 border border-rose-500/60 hover:bg-rose-900/60 hover:shadow-neon-red'
                      : 'bg-slate-800/30 text-slate-600 border border-slate-700/40 cursor-not-allowed'
                    }`}
                  title="触发围栏联锁"
                >
                  <ShieldAlert size={12} />
                </button>
                <button
                  onClick={onRelease}
                  className="flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono
                    bg-emerald-900/30 text-emerald-400 border border-emerald-500/50
                    hover:bg-emerald-900/50 hover:shadow-neon-green transition-all"
                  title="解除围栏锁定"
                >
                  <ShieldCheck size={12} />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={onStartAccept}
                  className="flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono
                    bg-cyan-900/30 text-cyan-400 border border-cyan-500/50
                    hover:bg-cyan-900/50 hover:shadow-neon-cyan transition-all"
                  title="开始验收测试"
                >
                  <Activity size={12} />
                </button>
                <button
                  onClick={onToggleArmed}
                  className={`flex items-center justify-center gap-0.5 w-7 h-7 rounded text-[10px] font-mono transition-all
                    ${zone.fenceArmed
                      ? 'bg-purple-900/40 text-purple-300 border border-purple-500/50 hover:bg-purple-900/60'
                      : 'bg-slate-800/50 text-slate-400 border border-slate-600/50 hover:bg-slate-700/60'
                    }`}
                  title={zone.fenceArmed ? '撤防' : '布防'}
                >
                  {zone.fenceArmed ? <Lock size={12} /> : <Unlock size={12} />}
                </button>
              </div>
            </>
          )}

          {isAccepting && (
            <button
              onClick={onConfirmStep}
              className="flex items-center justify-center gap-1 px-3 h-9 rounded text-[11px] font-mono
                bg-cyan-900/40 text-cyan-300 border border-cyan-500/60
                hover:bg-cyan-900/60 hover:shadow-neon-cyan transition-all animate-pulse"
            >
              <Play size={12} />
              验收步骤 {Math.min(zone.acceptCount + 1, 3)}/3
            </button>
          )}

          {isAccepted && (
            <div className="flex items-center justify-center gap-1 px-3 h-9 rounded text-[11px] font-mono
              bg-emerald-900/40 text-emerald-300 border border-emerald-500/60 shadow-neon-green"
            >
              <CheckCircle size={14} />
              验收通过
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
