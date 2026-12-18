'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ShieldAlert,
  Cpu,
  Download,
  Upload,
  Play,
  Info,
  Crosshair,
  Layers,
  CheckCircle2,
  BatteryCharging,
  GitCompare,
  BookmarkCheck,
  Trash2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  Scatter,
  ComposedChart,
} from 'recharts';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'https://antellay-backend.onrender.com';

const buildApiHeaders = (extraHeaders = {}) => {
  const headers = { ...extraHeaders };
  const apiKey = process.env.NEXT_PUBLIC_AEGIS_API_KEY;
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
};

function buildEpisodes(triageLog = [], decisions = {}) {
  if (!Array.isArray(triageLog) || triageLog.length === 0) return [];

  const sorted = [...triageLog].sort((a, b) => Number(a.timestep) - Number(b.timestep));
  const episodes = [];

  for (const row of sorted) {
    const step = Number(row.timestep);
    const score = Number(row.Anomaly_Score ?? 0);
    const prev = episodes[episodes.length - 1];

    if (prev && step - prev.endStep <= 2) {
      prev.endStep = step;
      prev.timesteps.push(step);
      prev.count += 1;
      if (score > prev.peakScore) {
        prev.peakScore = score;
        prev.peakTimestep = step;
      }
      if (row.Severity === 'High') prev.severity = 'High';
      if (row.Anomaly_Pattern && !prev.patterns.includes(row.Anomaly_Pattern)) {
        prev.patterns.push(row.Anomaly_Pattern);
      }
    } else {
      episodes.push({
        id: `ep-${step}`,
        startStep: step,
        endStep: step,
        timesteps: [step],
        count: 1,
        peakScore: score,
        peakTimestep: step,
        severity: row.Severity || 'Medium',
        patterns: row.Anomaly_Pattern ? [row.Anomaly_Pattern] : [],
        evidence: row.Pattern_Evidence || '',
        signals: row.Supporting_Evidence || '',
      });
    }
  }

  return episodes.map((ep) => {
    const states = ep.timesteps.map((t) => decisions[t]).filter(Boolean);
    let status = 'pending';
    if (states.length > 0 && states.every((s) => s === 'dismissed')) status = 'dismissed';
    else if (states.some((s) => s === 'confirmed')) status = 'confirmed';
    return { ...ep, status };
  });
}

export default function AegisDashboard() {
  const [activeTab, setActiveTab] = useState('overview');
  const [dataSourceMode, setDataSourceMode] = useState('benchmark'); // 'benchmark' | 'simulated' | 'upload'
  const [selectedChannel, setSelectedChannel] = useState('P-1');
  const [detectorType, setDetectorType] = useState('Isolation Forest (Unsupervised ML)');
  const [thresholdPct, setThresholdPct] = useState(1.0);
  const [uploadedFile, setUploadedFile] = useState(null);

  const [apiData, setApiData] = useState(null);
  const [pinnedSnapshot, setPinnedSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [highlightWindow, setHighlightWindow] = useState(null);

  // Human-in-the-Loop Triage State
  const [triageDecisions, setTriageDecisions] = useState({}); // { [timestep]: 'confirmed' | 'dismissed' }

  const runAnalysis = async (
    overrideMode = dataSourceMode,
    overrideChannel = selectedChannel,
    overrideDetector = detectorType,
    overrideThreshold = thresholdPct,
    overrideFile = uploadedFile
  ) => {
    setLoading(true);
    setErrorMsg('');
    setHighlightWindow(null);
    setTriageDecisions({});

    try {
      let response;
      if (overrideMode === 'benchmark') {
        const params = new URLSearchParams({
          channel: overrideChannel,
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        response = await fetch(`${API_BASE_URL}/run-inference?${params.toString()}`, {
          headers: buildApiHeaders(),
        });
      } else if (overrideMode === 'simulated') {
        const params = new URLSearchParams({
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        response = await fetch(`${API_BASE_URL}/simulated-health-demo?${params.toString()}`, {
          headers: buildApiHeaders(),
        });
      } else {
        if (!overrideFile) {
          setErrorMsg('Please select a .csv or .parquet telemetry file before running inference.');
          setLoading(false);
          return;
        }
        const params = new URLSearchParams({
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        const formData = new FormData();
        formData.append('file', overrideFile);

        response = await fetch(`${API_BASE_URL}/upload-telemetry?${params.toString()}`, {
          method: 'POST',
          headers: buildApiHeaders(),
          body: formData,
        });
      }

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `Request failed with HTTP ${response.status}`);
      }
      setApiData(data);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to connect to AEGIS telemetry backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runAnalysis('benchmark', 'P-1', 'Isolation Forest (Unsupervised ML)', 1.0, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleModeSwitch = (mode) => {
    setDataSourceMode(mode);
    if (mode === 'benchmark') {
      runAnalysis('benchmark', selectedChannel, detectorType, thresholdPct, null);
    } else if (mode === 'simulated') {
      runAnalysis('simulated', selectedChannel, detectorType, thresholdPct, null);
    }
  };

  const chartData = useMemo(() => {
    if (!apiData?.predictions) return [];
    return apiData.predictions.map((row) => ({
      ...row,
      anomalyMarker: row.Predicted_Anomaly === 1 ? row.value : null,
    }));
  }, [apiData]);

  const overviewSummary = useMemo(() => {
    if (!apiData) {
      return {
        flaggedCount: 0,
        highSeverityCount: 0,
        maxSeverity: 'None',
        healthScore: 100,
        hasLabels: false,
        firstAnomalyStep: null,
      };
    }
    const preds = apiData.predictions || [];
    const flagged = preds.filter((p) => p.Predicted_Anomaly === 1);
    const highCount = flagged.filter((p) => p.Severity === 'High').length;
    const maxSeverity =
      highCount > 0 ? 'High' : flagged.length > 0 ? 'Medium' : 'Nominal';
    const penalty = Math.min(65, flagged.length * 3 + highCount * 10);
    const healthScore = Math.max(0, 100 - penalty);
    const hasLabels =
      apiData.metrics?.precision !== null && apiData.metrics?.precision !== undefined;
    const firstAnomalyStep =
      flagged.length > 0 ? Number(flagged[0].timestep) : null;

    return {
      flaggedCount: flagged.length,
      highSeverityCount: highCount,
      maxSeverity,
      healthScore,
      hasLabels,
      firstAnomalyStep,
    };
  }, [apiData]);

  const episodes = useMemo(
    () => buildEpisodes(apiData?.triage_log || [], triageDecisions),
    [apiData, triageDecisions]
  );

  const triageCounts = useMemo(() => {
    const log = apiData?.triage_log || [];
    let confirmed = 0;
    let dismissed = 0;
    for (const item of log) {
      if (triageDecisions[item.timestep] === 'confirmed') confirmed += 1;
      if (triageDecisions[item.timestep] === 'dismissed') dismissed += 1;
    }
    return { confirmed, dismissed };
  }, [apiData, triageDecisions]);

  const comparisonDiff = useMemo(() => {
    if (!apiData || !pinnedSnapshot) return null;

    const curFlagged = (apiData.predictions || []).filter((p) => p.Predicted_Anomaly === 1).length;
    const refFlagged = (pinnedSnapshot.data.predictions || []).filter(
      (p) => p.Predicted_Anomaly === 1
    ).length;

    const curF1 = apiData.metrics?.f1;
    const refF1 = pinnedSnapshot.data.metrics?.f1;
    const f1Delta =
      typeof curF1 === 'number' && typeof refF1 === 'number'
        ? (curF1 - refF1).toFixed(1)
        : null;

    const curSteps = new Set(
      (apiData.predictions || [])
        .filter((p) => p.Predicted_Anomaly === 1)
        .map((p) => Number(p.timestep))
    );
    const refSteps = new Set(
      (pinnedSnapshot.data.predictions || [])
        .filter((p) => p.Predicted_Anomaly === 1)
        .map((p) => Number(p.timestep))
    );

    let overlap = 0;
    for (const s of curSteps) {
      if (refSteps.has(s)) overlap += 1;
    }
    const union = new Set([...curSteps, ...refSteps]).size;
    const jaccardPct = union > 0 ? ((overlap / union) * 100).toFixed(0) : '0';

    return {
      refLabel: `${pinnedSnapshot.detector} @ ${pinnedSnapshot.threshold}%`,
      curLabel: `${detectorType} @ ${thresholdPct}%`,
      flaggedDelta: curFlagged - refFlagged,
      f1Delta,
      jaccardPct,
    };
  }, [apiData, pinnedSnapshot, detectorType, thresholdPct]);

  const handlePinSnapshot = () => {
    if (!apiData) return;
    setPinnedSnapshot({
      sourceLabel: apiData.data_source?.label || 'Run',
      detector: detectorType,
      threshold: thresholdPct,
      data: apiData,
    });
  };

  const handleSetEpisodeDecision = (timesteps, decision) => {
    setTriageDecisions((prev) => {
      const next = { ...prev };
      for (const t of timesteps) {
        next[t] = prev[t] === decision ? undefined : decision;
      }
      return next;
    });
  };

  const handleHighlightWindow = (timestep, radius = 4) => {
    const step = Number(timestep);
    setHighlightWindow({
      x1: Math.max(0, step - radius),
      x2: step + radius,
      target: step,
    });
  };

  const handleExportCsv = () => {
    if (!apiData) return;

    const lines = [
      ['ANTELLAY AEGIS PROTOTYPE TELEMETRY REPORT'],
      ['Source Label', apiData.data_source?.label || ''],
      ['Source Type', apiData.data_source?.type || ''],
      ['Detector Model', detectorType],
      ['Tail Threshold (%)', String(thresholdPct)],
      ['Flagged Anomalies (Window)', String(overviewSummary.flaggedCount)],
      ['Episodes Detected', String(episodes.length)],
      ['Max Severity', overviewSummary.maxSeverity],
      ['Indicative Prototype Health Score', `${overviewSummary.healthScore} / 100`],
      ['Precision', apiData.metrics?.precision != null ? `${apiData.metrics.precision}%` : 'N/A'],
      ['Recall', apiData.metrics?.recall != null ? `${apiData.metrics.recall}%` : 'N/A'],
      ['F1 Score', apiData.metrics?.f1 != null ? `${apiData.metrics.f1}%` : 'N/A'],
      ['Confirmed Alerts', String(triageCounts.confirmed)],
      ['Dismissed Alerts', String(triageCounts.dismissed)],
      [],
      ['Episode Start', 'Episode End', 'Points', 'Peak Score', 'Severity', 'Patterns', 'Status'],
      ...episodes.map((ep) => [
        ep.startStep,
        ep.endStep,
        ep.count,
        ep.peakScore,
        ep.severity,
        ep.patterns.join(' | '),
        ep.status,
      ]),
      [],
      ['Timestep', 'Observed Value', 'Baseline Value', 'Anomaly Score', 'Severity', 'Pattern', 'Operator Triage'],
      ...(apiData.triage_log || []).map((item) => [
        item.timestep,
        item.value,
        item.baseline_value,
        item.Anomaly_Score,
        item.Severity,
        item.Anomaly_Pattern,
        triageDecisions[item.timestep] || 'pending',
      ]),
    ];

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      lines
        .map((row) =>
          row
            .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
            .join(',')
        )
        .join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `aegis_telemetry_report_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex flex-col lg:flex-row font-sans">
      {/* LEFT SIDEBAR */}
      <aside className="w-full lg:w-64 bg-[#050B16] border-b lg:border-b-0 lg:border-r border-[#152338] p-4 flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-3 pb-4 border-b border-[#152338]">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center text-cyan-400">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-wider text-white">AEGIS ANTELLAY</div>
              <div className="text-[10px] font-mono text-cyan-400">AEGIS PROTOTYPE V2.3</div>
            </div>
          </div>

          <nav className="mt-5 space-y-1.5">
            {[
              { id: 'overview', label: 'Overview', icon: Activity },
              { id: 'detection', label: 'AI Anomaly Detection', icon: ShieldAlert },
              { id: 'rca', label: 'Root Cause Analysis', icon: Crosshair },
              { id: 'health', label: 'Predictive Health', icon: BatteryCharging },
              {
                id: 'triage',
                label: 'Episodes & Triage',
                icon: AlertTriangle,
                badge: episodes.length,
              },
            ].map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition ${
                    active
                      ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 hover:bg-[#0A1628] hover:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 pt-4 border-t border-[#152338] space-y-2">
          <button
            onClick={handlePinSnapshot}
            disabled={!apiData}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#081220] hover:bg-[#0E223D] border border-[#1E3A5F] text-xs font-mono text-amber-300 disabled:opacity-40 transition"
          >
            <BookmarkCheck className="w-3.5 h-3.5" />
            PIN BASELINE RUN
          </button>
          <button
            onClick={handleExportCsv}
            disabled={!apiData}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0A1628] hover:bg-[#10223D] border border-[#1E3A5F] text-xs font-mono text-cyan-300 disabled:opacity-40 transition"
          >
            <Download className="w-3.5 h-3.5" />
            EXPORT CSV
          </button>
          <div className="text-[10px] font-mono text-slate-500 leading-relaxed">
            Prototype Decision Support · Human Review Required
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="flex-1 p-4 lg:p-6 space-y-5 overflow-y-auto">
        {/* CONTROL HEADER */}
        <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold tracking-wide text-white">
              TELEMETRY ANOMALY INTELLIGENCE
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-xl">
              Episode-grouped anomaly triage, pinned detector/threshold A/B comparison, and leak-free evaluation.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-[#030712] border border-[#152338] p-1">
                {['benchmark', 'simulated', 'upload'].map((mode) => (
                  <button
                    key={mode}
                    onClick={() => handleModeSwitch(mode)}
                    className={`px-3 py-1.5 rounded-md text-[11px] font-mono uppercase transition ${
                      dataSourceMode === mode
                        ? 'bg-[#0E223D] text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {mode === 'benchmark'
                      ? 'NASA BENCHMARK'
                      : mode === 'simulated'
                      ? 'SIMULATED DEMO'
                      : 'CUSTOM UPLOAD'}
                  </button>
                ))}
              </div>

              {dataSourceMode === 'benchmark' && (
                <select
                  value={selectedChannel}
                  onChange={(e) => setSelectedChannel(e.target.value)}
                  className="bg-[#030712] border border-[#1E3A5F] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
                >
                  <option value="P-1">Channel P-1 (SMAP Power)</option>
                  <option value="S-1">Channel S-1 (SMAP Solar)</option>
                  <option value="E-1">Channel E-1 (SMAP Thermal)</option>
                  <option value="T-1">Channel T-1 (MSL Thermal)</option>
                  <option value="M-1">Channel M-1 (MSL Mobility)</option>
                  <option value="F-1">Channel F-1 (MSL Avionics)</option>
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {dataSourceMode === 'upload' && (
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#030712] border border-[#1E3A5F] text-xs font-mono text-slate-300 cursor-pointer hover:border-cyan-500/50">
                  <Upload className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="truncate max-w-[180px]">
                    {uploadedFile ? uploadedFile.name : 'Choose .csv / .parquet'}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.parquet"
                    className="hidden"
                    onChange={(e) => setUploadedFile(e.target.files?.[0] || null)}
                  />
                </label>
              )}

              <select
                value={detectorType}
                onChange={(e) => setDetectorType(e.target.value)}
                className="bg-[#030712] border border-[#1E3A5F] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
              >
                <option value="Isolation Forest (Unsupervised ML)">Isolation Forest</option>
                <option value="Rolling Robust Baseline">Rolling Robust Baseline</option>
              </select>

              <div className="flex items-center gap-1.5 bg-[#030712] border border-[#1E3A5F] rounded-lg px-2.5 py-1.5 text-xs font-mono">
                <span className="text-slate-400">Tail %:</span>
                <input
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={thresholdPct}
                  onChange={(e) => setThresholdPct(Number(e.target.value))}
                  className="w-12 bg-transparent text-cyan-300 focus:outline-none"
                />
              </div>

              <button
                onClick={() => runAnalysis()}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-mono text-xs font-bold transition disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {loading ? 'RUNNING...' : 'RUN INFERENCE'}
              </button>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="bg-rose-950/50 border border-rose-500/40 rounded-xl p-4 text-xs font-mono text-rose-200 flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* PINNED RUN A/B DELTA BAR */}
        {comparisonDiff && (
          <div className="bg-[#081220] border border-amber-500/30 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
            <div className="flex items-center gap-2 text-amber-300">
              <GitCompare className="w-4 h-4 shrink-0" />
              <span>
                <strong>A/B Diff:</strong> {comparisonDiff.curLabel} vs. pinned{' '}
                {comparisonDiff.refLabel}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-200">
              <span>
                Flagged Δ:{' '}
                <strong className={comparisonDiff.flaggedDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                  {comparisonDiff.flaggedDelta > 0 ? `+${comparisonDiff.flaggedDelta}` : comparisonDiff.flaggedDelta}
                </strong>
              </span>
              {comparisonDiff.f1Delta !== null && (
                <span>
                  F1 Δ:{' '}
                  <strong className={Number(comparisonDiff.f1Delta) >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    {Number(comparisonDiff.f1Delta) > 0 ? `+${comparisonDiff.f1Delta}%` : `${comparisonDiff.f1Delta}%`}
                  </strong>
                </span>
              )}
              <span>
                Step Overlap: <strong className="text-cyan-300">{comparisonDiff.jaccardPct}%</strong>
              </span>
              <button
                onClick={() => setPinnedSnapshot(null)}
                className="text-slate-400 hover:text-white inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear
              </button>
            </div>
          </div>
        )}

        {apiData && (
          <>
            {/* PROVENANCE DISCLOSURE BANNER */}
            <div className="bg-[#060D1A] border border-cyan-500/30 rounded-xl px-4 py-3 flex items-start gap-3">
              <Info className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div className="text-xs space-y-1">
                <div className="text-slate-200">
                  <span className="font-mono font-bold text-cyan-300 mr-2">
                    [{apiData.data_source?.type?.toUpperCase().replace('_', ' ')}]
                  </span>
                  {apiData.data_source?.disclosure}
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  Source: {apiData.data_source?.label} · Live:{' '}
                  {String(apiData.data_source?.is_live ?? false)} · Simulated:{' '}
                  {String(apiData.data_source?.is_simulated ?? false)}
                </div>
              </div>
            </div>

            {/* OVERVIEW SUMMARY CARDS */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  TELEMETRY & SOURCE
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {apiData.data_source?.label}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  {episodes.length} contiguous anomaly episode(s)
                </div>
              </div>

              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  FLAGGED ANOMALIES & MAX SEV
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {overviewSummary.flaggedCount} flagged · Max:{' '}
                  <span
                    className={
                      overviewSummary.maxSeverity === 'High'
                        ? 'text-rose-400'
                        : overviewSummary.maxSeverity === 'Medium'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }
                  >
                    {overviewSummary.maxSeverity}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  Confirmed: {triageCounts.confirmed} · Dismissed: {triageCounts.dismissed}
                </div>
              </div>

              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-400 uppercase">
                    INDICATIVE PROTOTYPE HEALTH SCORE
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[9px] font-mono text-amber-300">
                    NOT OPERATIONAL CERTIFICATION
                  </span>
                </div>
                <div className="text-xl font-bold font-mono text-cyan-300 mt-1.5">
                  {overviewSummary.healthScore} / 100
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-1">
                  Formula: 100 - min(65, flagged_count * 3 + high_severity_count * 10).
                </div>
              </div>
            </div>

            {/* METRICS ROW */}
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              {[
                {
                  label: 'PRECISION',
                  val: apiData.metrics?.precision != null ? `${apiData.metrics.precision}%` : 'N/A',
                },
                {
                  label: 'RECALL',
                  val: apiData.metrics?.recall != null ? `${apiData.metrics.recall}%` : 'N/A',
                },
                {
                  label: 'F1 SCORE',
                  val: apiData.metrics?.f1 != null ? `${apiData.metrics.f1}%` : 'N/A',
                  accent: true,
                },
                {
                  label: 'FALSE POS RATE',
                  val: apiData.metrics?.fpr != null ? `${apiData.metrics.fpr}%` : 'N/A',
                },
                {
                  label: 'SEQ CAUGHT',
                  val:
                    apiData.metrics?.detected_sequences != null
                      ? `${apiData.metrics.detected_sequences} / ${apiData.metrics.total_sequences}`
                      : 'N/A',
                },
                {
                  label: 'MEAN DELAY',
                  val: apiData.metrics?.mean_detection_delay || 'N/A',
                },
              ].map((m, idx) => (
                <div
                  key={idx}
                  className="bg-[#060D1A] border border-[#152338] rounded-xl p-3.5"
                >
                  <div className="text-[10px] font-mono text-slate-400">{m.label}</div>
                  <div
                    className={`text-lg font-bold font-mono mt-1 ${
                      m.accent ? 'text-cyan-300' : 'text-white'
                    }`}
                  >
                    {m.val}
                  </div>
                </div>
              ))}
            </div>

            {/* SIGNAL & ANOMALY CHART */}
            {(activeTab === 'overview' || activeTab === 'detection') && (
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-white tracking-wide">
                      TELEMETRY SIGNAL & ANOMALY DETECTION
                    </h2>
                    <p className="text-xs text-slate-400">
                      Observed signal vs. causal rolling baseline (full returned window)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                    {overviewSummary.firstAnomalyStep !== null && (
                      <button
                        onClick={() => handleHighlightWindow(overviewSummary.firstAnomalyStep, 8)}
                        className="px-2.5 py-1 rounded bg-pink-500/15 border border-pink-500/40 text-pink-300 hover:bg-pink-500/25"
                      >
                        Jump to First Anomaly (T+{overviewSummary.firstAnomalyStep})
                      </button>
                    )}
                    {highlightWindow && (
                      <button
                        onClick={() => setHighlightWindow(null)}
                        className="text-amber-300 underline"
                      >
                        Clear Window (T+{highlightWindow.target})
                      </button>
                    )}
                  </div>
                </div>

                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#152338" />
                      <XAxis dataKey="timestep" stroke="#64748B" fontSize={11} />
                      <YAxis stroke="#64748B" fontSize={11} domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#050B16',
                          borderColor: '#1E3A5F',
                          fontSize: '12px',
                        }}
                      />
                      {highlightWindow && (
                        <ReferenceArea
                          x1={highlightWindow.x1}
                          x2={highlightWindow.x2}
                          fill="#F59E0B"
                          fillOpacity={0.18}
                          stroke="#F59E0B"
                          strokeOpacity={0.5}
                        />
                      )}
                      <Line
                        type="monotone"
                        dataKey="value"
                        stroke="#22D3EE"
                        strokeWidth={2}
                        dot={false}
                        name="Observed"
                      />
                      <Line
                        type="monotone"
                        dataKey="baseline_value"
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        dot={false}
                        name="Baseline"
                      />
                      <Scatter
                        dataKey="anomalyMarker"
                        fill="#EC4899"
                        name="Predicted Anomaly"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* LOWER PANELS: RCA + PREDICTIVE HEALTH + EPISODE TRIAGE */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {(activeTab === 'overview' || activeTab === 'rca') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                        ROOT CAUSE HYPOTHESES
                      </h3>
                      <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-mono text-amber-300">
                        HYPOTHESIS ONLY
                      </span>
                    </div>

                    <div className="text-[11px] text-amber-300/90 mb-3">
                      {apiData.root_cause?.disclaimer}
                    </div>

                    <div className="text-sm font-bold text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      {apiData.root_cause?.primary_suspect}
                    </div>

                    <div className="mt-3 space-y-1.5">
                      {(apiData.root_cause?.ranked_hypotheses || []).map((hyp, i) => (
                        <div
                          key={i}
                          className="bg-[#081220] border border-[#152338] rounded p-2 text-[11px] font-mono"
                        >
                          <div className="text-slate-200 font-semibold">
                            #{i + 1} {hyp.subsystem}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {hyp.uncertainty}
                          </div>
                        </div>
                      ))}
                    </div>

                    {apiData.multi_channel?.is_multi_channel &&
                      apiData.multi_channel?.top_contributors?.length > 0 && (
                        <div className="mt-2.5 bg-[#081220] border border-[#152338] rounded p-2 text-[10px] font-mono space-y-1">
                          <div className="text-slate-400 uppercase">Channel Deviation Share</div>
                          <div className="flex flex-wrap gap-1.5">
                            {apiData.multi_channel.top_contributors.slice(0, 4).map((ch, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.5 rounded bg-[#0A1628] border border-[#1E3A5F] text-cyan-300"
                              >
                                {ch.channel}: {ch.contribution_pct}% (|Z|={ch.mean_abs_z})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              )}

              {(activeTab === 'overview' || activeTab === 'health') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                        PREDICTIVE HEALTH
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                          apiData.predictive_health?.available
                            ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {apiData.predictive_health?.available ? 'COMPUTED' : 'UNAVAILABLE'}
                      </span>
                    </div>

                    <div className="space-y-3 mt-4 text-xs font-mono">
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Current Battery / SoC:</span>
                        <span className="text-white font-bold">
                          {apiData.predictive_health?.battery_level || 'N/A'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Est. Time to Critical:</span>
                        <span className="text-amber-300 font-bold">
                          {apiData.predictive_health?.time_to_critical || 'N/A'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Risk Classification:</span>
                        <span className="text-cyan-300 font-bold">
                          {apiData.predictive_health?.risk_level || 'N/A'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-2.5 border-t border-[#152338] text-[10px] font-mono text-slate-400">
                    {apiData.predictive_health?.limitation}
                  </div>
                </div>
              )}

              {(activeTab === 'overview' || activeTab === 'triage') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                        ANOMALY EPISODES
                      </h3>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        Grouped from {apiData.triage_log?.length || 0} log entries
                      </div>
                    </div>
                    <Layers className="w-4 h-4 text-cyan-400" />
                  </div>

                  {episodes.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-xs font-mono text-slate-400 py-8">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 mr-2" />
                      No anomalous episodes in test window.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {[...episodes].reverse().map((ep) => (
                        <div
                          key={ep.id}
                          className={`bg-[#081220] border rounded-lg p-3 text-[11px] font-mono space-y-1.5 ${
                            ep.status === 'dismissed'
                              ? 'border-emerald-500/30 opacity-65'
                              : ep.status === 'confirmed'
                              ? 'border-rose-500/50'
                              : 'border-[#152338]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-white font-bold">
                              T+{ep.startStep} → T+{ep.endStep} ({ep.count} pts)
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40">
                              Peak {ep.peakScore}
                            </span>
                          </div>
                          <div className="text-slate-400 text-[10px]">
                            {ep.patterns.join(', ') || 'Deviation'} · {ep.evidence}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#152338]">
                            <button
                              onClick={() => handleHighlightWindow(ep.peakTimestep, 6)}
                              className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300"
                            >
                              <Crosshair className="w-3 h-3" />
                              Inspect episode
                            </button>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleSetEpisodeDecision(ep.timesteps, 'confirmed')}
                                className={`px-2 py-0.5 rounded text-[10px] border ${
                                  ep.status === 'confirmed'
                                    ? 'bg-rose-500/30 border-rose-400 text-rose-200'
                                    : 'bg-[#0A1628] border-[#1E3A5F] text-slate-300'
                                }`}
                              >
                                Confirm
                              </button>
                              <button
                                onClick={() => handleSetEpisodeDecision(ep.timesteps, 'dismissed')}
                                className={`px-2 py-0.5 rounded text-[10px] border ${
                                  ep.status === 'dismissed'
                                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                    : 'bg-[#0A1628] border-[#1E3A5F] text-slate-400'
                                }`}
                              >
                                Dismiss
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
