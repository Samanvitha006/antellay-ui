'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  Radio,
  ShieldAlert,
  Search,
  Cpu,
  Bell,
  Clock,
  Database,
  AlertTriangle,
  UploadCloud,
  RefreshCw,
  Play,
  Info,
  CheckCircle2,
  XCircle,
  Download,
  Crosshair,
  FlaskConical,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceArea,
} from 'recharts';

const DEFAULT_CHANNELS = [
  'P-1', 'S-1', 'E-1', 'E-2', 'E-3', 'T-1', 'T-2', 'G-1', 'D-1', 'A-1', 'M-1', 'F-1',
];

const SEVERITY_RANK = { High: 3, Medium: 2, Low: 1, Nominal: 0 };

export default function AegisDashboard() {
  const [activeTab, setActiveTab] = useState('overview');
  const [channels, setChannels] = useState(DEFAULT_CHANNELS);
  const [selectedChannel, setSelectedChannel] = useState('S-1');
  const [detectorType, setDetectorType] = useState('Isolation Forest (Unsupervised ML)');
  const [thresholdPct, setThresholdPct] = useState(1.0);
  const [dataSourceMode, setDataSourceMode] = useState('benchmark'); // 'benchmark' | 'simulated' | 'custom'
  const [fileName, setFileName] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [apiData, setApiData] = useState(null);
  const [highlightedStep, setHighlightedStep] = useState(null);

  const fileInputRef = useRef(null);
  const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');

  useEffect(() => {
    fetch(`${API_BASE}/channels`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.channels?.length) setChannels(data.channels);
      })
      .catch(() => {
        // Keep DEFAULT_CHANNELS fallback silently
      });
  }, [API_BASE]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      setFileName(file.name);
      setErrorMsg(null);
    }
  };

  const runAnalysis = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setHighlightedStep(null);

    try {
      let response;

      if (dataSourceMode === 'benchmark') {
        const params = new URLSearchParams({
          channel: selectedChannel,
          detector_type: detectorType,
          threshold_pct: String(thresholdPct),
        });
        response = await fetch(`${API_BASE}/run-inference?${params.toString()}`);
      } else if (dataSourceMode === 'simulated') {
        const params = new URLSearchParams({
          detector_type: detectorType,
          threshold_pct: String(thresholdPct),
        });
        response = await fetch(`${API_BASE}/simulated-health-demo?${params.toString()}`);
      } else {
        const file = fileInputRef.current?.files?.[0];
        if (!file) {
          setErrorMsg('Please select a valid .csv or .parquet telemetry file first.');
          setIsLoading(false);
          return;
        }
        const formData = new FormData();
        formData.append('file', file);
        const params = new URLSearchParams({
          detector_type: detectorType,
          threshold_pct: String(thresholdPct),
        });
        response = await fetch(`${API_BASE}/upload-telemetry?${params.toString()}`, {
          method: 'POST',
          body: formData,
        });
      }

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({ detail: response.statusText }));
        throw new Error(errBody.detail || `Server returned HTTP ${response.status}`);
      }

      const json = await response.json();
      setApiData(json);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error during inference.';
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const chartData = useMemo(() => {
    if (!apiData?.predictions) return [];
    return apiData.predictions.map((p) => ({
      rawTimestep: Number(p.timestep),
      step: `T+${p.timestep}`,
      value: Number(Number(p.value).toFixed(4)),
      baseline: p.baseline_value !== undefined && p.baseline_value !== null ? Number(Number(p.baseline_value).toFixed(4)) : null,
      anomalyVal: p.Predicted_Anomaly === 1 ? Number(Number(p.value).toFixed(4)) : null,
      score: Number(Number(p.Anomaly_Score).toFixed(4)),
      severity: p.Severity || 'Nominal',
      pattern: p.Anomaly_Pattern || 'Nominal',
      groundTruth: p.ground_truth === 1,
    }));
  }, [apiData]);

  const highlightRange = useMemo(() => {
    if (highlightedStep === null || !chartData.length) return null;
    const idx = chartData.findIndex((d) => d.rawTimestep === Number(highlightedStep));
    if (idx === -1) return null;
    const startIdx = Math.max(0, idx - 3);
    const endIdx = Math.min(chartData.length - 1, idx + 3);
    return {
      x1: chartData[startIdx].step,
      x2: chartData[endIdx].step,
    };
  }, [highlightedStep, chartData]);

  const overviewSummary = useMemo(() => {
    if (!apiData) return null;
    const preds = apiData.predictions || [];
    const flagged = preds.filter((p) => p.Predicted_Anomaly === 1);
    const anomalyCount = flagged.length;
    let highestSeverity = 'None';
    let highestRank = 0;
    for (const f of flagged) {
      const rank = SEVERITY_RANK[f.Severity] || 0;
      if (rank > highestRank) {
        highestRank = rank;
        highestSeverity = f.Severity || 'Low';
      }
    }
    const highCount = flagged.filter((f) => f.Severity === 'High').length;
    // Indicative prototype score formula: 100 - min(65, anomalyCount * 3 + highCount * 10)
    const indicativeScore = Math.max(10, Math.round(100 - Math.min(65, anomalyCount * 3 + highCount * 10)));
    const hasLabels = apiData.metrics?.f1 !== null && apiData.metrics?.f1 !== undefined;

    return {
      anomalyCount,
      highestSeverity,
      indicativeScore,
      hasLabels,
    };
  }, [apiData]);

  const exportCsvReport = () => {
    if (!apiData) return;
    const rows = [
      ['Section', 'Field', 'Value'],
      ['Provenance', 'Source Label', apiData.data_source?.label || 'N/A'],
      ['Provenance', 'Source Type', apiData.data_source?.type || 'N/A'],
      ['Provenance', 'Live Feed', String(Boolean(apiData.data_source?.is_live))],
      ['Provenance', 'Simulated', String(Boolean(apiData.data_source?.is_simulated))],
      ['Model', 'Detector', detectorType],
      ['Model', 'Tail Threshold %', String(thresholdPct)],
      ['Metrics', 'Precision', String(apiData.metrics?.precision ?? 'N/A')],
      ['Metrics', 'Recall', String(apiData.metrics?.recall ?? 'N/A')],
      ['Metrics', 'F1 Score', String(apiData.metrics?.f1 ?? 'N/A')],
      ['Metrics', 'False Positive Rate', String(apiData.metrics?.fpr ?? 'N/A')],
      ['Metrics', 'Mean Detection Delay', String(apiData.metrics?.mean_detection_delay ?? 'N/A')],
      ['RCA', 'Primary Suspect (Hypothesis)', apiData.root_cause?.primary_suspect || 'N/A'],
      ['RCA', 'Disclaimer', apiData.root_cause?.disclaimer || 'AI hypothesis requiring human review'],
      ['Predictive Health', 'Battery / SoC', apiData.predictive_health?.battery_level || 'N/A'],
      ['Predictive Health', 'Est. Time to Critical', apiData.predictive_health?.time_to_critical || 'N/A'],
      ['Predictive Health', 'Risk Level', apiData.predictive_health?.risk_level || 'N/A'],
      ['Limitations', 'Prototype Scope', 'Batch analytics prototype; not live downlink or certified flight readiness.'],
    ];

    for (const ev of apiData.triage_log || []) {
      rows.push([
        'Anomaly Event',
        `Timestep ${ev.timestep}`,
        `Severity=${ev.Severity || 'N/A'}; Pattern=${ev.Anomaly_Pattern || 'N/A'}; Score=${ev.Anomaly_Score}; Evidence=${ev.Supporting_Evidence || ''}`,
      ]);
    }

    const csvContent = rows
      .map((r) => r.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aegis-prototype-report-${selectedChannel || 'upload'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const fmtPct = (val) =>
    val === null || val === undefined ? 'N/A' : `${(Number(val) * 100).toFixed(1)}%`;

  const navItems = [
    { id: 'overview', label: 'Overview', icon: <Activity size={15} /> },
    { id: 'anomaly', label: 'AI Anomaly Detection', icon: <ShieldAlert size={15} /> },
    { id: 'rca', label: 'Root Cause Analysis', icon: <Search size={15} /> },
    { id: 'health', label: 'Predictive Health', icon: <Cpu size={15} /> },
    { id: 'alerts', label: 'Triage & Alerts', icon: <Bell size={15} />, badge: apiData?.triage_log?.length || 0 },
  ];

  const activeChannelOrFile =
    dataSourceMode === 'benchmark'
      ? `Channel ${selectedChannel}`
      : dataSourceMode === 'simulated'
      ? 'SIM-PWR-THM (Simulated)'
      : fileName || 'Uploaded File';

  return (
    <div className="flex flex-col md:flex-row min-h-screen w-full bg-[#030712] text-slate-300 font-sans">
      {/* LEFT SIDEBAR */}
      <aside className="w-full md:w-60 bg-[#060D1A] border-b md:border-b-0 md:border-r border-[#152338] flex flex-col justify-between shrink-0">
        <div>
          <div className="p-4 border-b border-[#152338] flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-[#0055ff] to-[#00e5ff] flex items-center justify-center font-black text-black text-base">
              A
            </div>
            <div>
              <div className="text-[13px] font-bold tracking-wider text-white">ANTELLAY SPACE</div>
              <div className="text-[10px] text-[#00e5ff] font-mono tracking-widest">AEGIS PROTOTYPE V2.1</div>
            </div>
          </div>

          <nav className="p-2 flex flex-row md:flex-col gap-1 overflow-x-auto text-xs">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center justify-between px-3 py-2 rounded-lg whitespace-nowrap transition-colors ${
                  activeTab === item.id
                    ? 'bg-[#00e5ff]/10 text-[#00e5ff] border-l-2 border-[#00e5ff] font-medium'
                    : 'text-slate-400 hover:text-white hover:bg-[#0B1526]'
                }`}
              >
                <span className="flex items-center gap-2">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge ? (
                  <span className="ml-2 text-[10px] font-mono px-1.5 bg-red-900/60 border border-red-700 text-red-300 rounded font-bold">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>

        <div className="hidden md:block p-3 border-t border-[#152338] space-y-2">
          <div className="bg-[#0A1628] border border-[#1E3A5F] p-2.5 rounded-lg">
            <div className="text-[9px] text-slate-400 uppercase font-mono">TELEMETRY MODE</div>
            <div className="text-xs text-white font-semibold mt-0.5">NON-LIVE · BATCH PROTOTYPE</div>
            <div className="text-[10px] text-slate-400 font-mono mt-1">live: false</div>
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* TOP HEADER */}
        <header className="bg-[#060D1A] border-b border-[#152338] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2 text-slate-400">
            <span>Mission Intelligence</span>
            <span>/</span>
            <span className="text-white font-medium">AEGIS Telemetry Analytics</span>
            <span className="px-2 py-0.5 rounded bg-amber-950/50 border border-amber-700/60 text-amber-300 text-[10px]">
              NON-LIVE PROTOTYPE (LIVE: FALSE)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 bg-[#0A1628] border border-[#1E3A5F] px-2.5 py-1 rounded text-slate-300">
              <Database size={13} className="text-[#00e5ff]" />
              {apiData ? apiData.data_source.label : `${activeChannelOrFile} (Ready)`}
            </span>
            {apiData && (
              <button
                onClick={exportCsvReport}
                className="flex items-center gap-1.5 bg-[#0A1628] hover:bg-[#10233F] border border-[#00e5ff]/50 text-[#00e5ff] px-2.5 py-1 rounded cursor-pointer"
              >
                <Download size={13} />
                <span>EXPORT CSV</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col gap-4">
          {/* GUIDED DEMO FLOW BAR (P2.5) */}
          <div className="bg-[#060D1A]/80 border border-[#152338] rounded-lg px-3 py-2 text-[11px] font-mono text-slate-400 overflow-x-auto whitespace-nowrap">
            <span className="text-[#00e5ff] font-bold mr-2">DEMO FLOW:</span>
            1. Choose Dataset → 2. Inspect Source/Columns → 3. Run Analysis → 4. Review Anomalies & Evidence → 5. Inspect RCA & Health → 6. Export CSV
          </div>

          {/* CONTROLS BAR */}
          <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col xl:flex-row xl:items-end justify-between gap-4">
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">TELEMETRY ANOMALY INTELLIGENCE</h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Benchmark validation, clearly labelled simulated power/thermal demo, or leak-free custom CSV/Parquet analysis.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              {/* Source Switch */}
              <div className="flex flex-wrap bg-[#081220] border border-[#152338] p-0.5 rounded-lg">
                <button
                  onClick={() => setDataSourceMode('benchmark')}
                  className={`px-2.5 py-1.5 rounded cursor-pointer ${
                    dataSourceMode === 'benchmark' ? 'bg-[#132438] text-white font-semibold' : 'text-slate-400'
                  }`}
                >
                  NASA BENCHMARK
                </button>
                <button
                  onClick={() => setDataSourceMode('simulated')}
                  className={`px-2.5 py-1.5 rounded flex items-center gap-1 cursor-pointer ${
                    dataSourceMode === 'simulated' ? 'bg-[#132438] text-amber-300 font-semibold' : 'text-slate-400'
                  }`}
                >
                  <FlaskConical size={12} />
                  <span>SIMULATED DEMO</span>
                </button>
                <button
                  onClick={() => setDataSourceMode('custom')}
                  className={`px-2.5 py-1.5 rounded cursor-pointer ${
                    dataSourceMode === 'custom' ? 'bg-[#132438] text-white font-semibold' : 'text-slate-400'
                  }`}
                >
                  CUSTOM UPLOAD
                </button>
              </div>

              {/* Channel or File Input */}
              {dataSourceMode === 'benchmark' && (
                <select
                  value={selectedChannel}
                  onChange={(e) => setSelectedChannel(e.target.value)}
                  className="bg-[#0A1628] border border-[#1E3A5F] rounded px-2.5 py-1.5 text-slate-200 outline-none"
                >
                  {channels.map((ch) => (
                    <option key={ch} value={ch}>
                      Channel {ch}
                    </option>
                  ))}
                </select>
              )}

              {dataSourceMode === 'simulated' && (
                <span className="bg-amber-950/30 border border-amber-700/60 text-amber-300 rounded px-2.5 py-1.5">
                  Simulated SoC + Bus V + Temp
                </span>
              )}

              {dataSourceMode === 'custom' && (
                <>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept=".csv,.parquet"
                    className="hidden"
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="border border-dashed border-[#1E3A5F] hover:border-[#00e5ff] text-slate-300 px-3 py-1.5 rounded flex items-center gap-1.5 cursor-pointer"
                  >
                    <UploadCloud size={14} />
                    <span>{fileName || 'SELECT CSV / PARQUET'}</span>
                  </button>
                </>
              )}

              {/* Model Selector */}
              <select
                value={detectorType}
                onChange={(e) => setDetectorType(e.target.value)}
                className="bg-[#0A1628] border border-[#1E3A5F] rounded px-2.5 py-1.5 text-slate-200 outline-none"
              >
                <option value="Isolation Forest (Unsupervised ML)">Isolation Forest</option>
                <option value="Rolling Robust Baseline (Statistical)">Rolling Robust Baseline</option>
              </select>

              {/* Threshold */}
              <label className="flex items-center gap-1.5 bg-[#0A1628] border border-[#1E3A5F] rounded px-2.5 py-1.5 text-slate-300">
                <span>Tail %:</span>
                <input
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={thresholdPct}
                  onChange={(e) => setThresholdPct(Number(e.target.value))}
                  className="w-12 bg-transparent text-[#00e5ff] font-bold outline-none"
                />
              </label>

              {/* Run Button */}
              <button
                onClick={runAnalysis}
                disabled={isLoading}
                className="bg-[#00e5ff] hover:bg-[#00cce6] disabled:bg-slate-700 text-black font-bold px-4 py-1.5 rounded flex items-center gap-1.5 cursor-pointer"
              >
                {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" />}
                <span>{isLoading ? 'ANALYZING...' : 'RUN INFERENCE'}</span>
              </button>
            </div>
          </div>

          {/* DATA PROVENANCE DISCLOSURE BANNER (P2.1) */}
          {apiData && (
            <div className="bg-blue-950/30 border border-blue-800/60 rounded-lg px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
              <div className="flex items-start gap-2.5">
                <Info size={16} className="text-[#00e5ff] shrink-0 mt-0.5" />
                <div>
                  <span className="font-mono font-bold text-white uppercase mr-2">
                    [{apiData.data_source.type.replace('_', ' ')}]
                  </span>
                  <span className="text-slate-300">{apiData.data_source.disclosure}</span>
                  <div className="text-[11px] font-mono text-slate-400 mt-1">
                    Source: {apiData.data_source.label} · Live: {String(Boolean(apiData.data_source.is_live))} · Simulated: {String(Boolean(apiData.data_source.is_simulated))} · Caveat: Dimensionless/batch telemetry; not a live downlink.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ERROR STATE */}
          {errorMsg && (
            <div className="bg-red-950/40 border border-red-800 rounded-lg p-3.5 flex items-center gap-2.5 text-xs text-red-200">
              <XCircle size={16} className="text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* EMPTY STATE */}
          {!apiData && !isLoading && !errorMsg && (
            <div className="bg-[#060D1A] border border-dashed border-[#1E3A5F] rounded-xl p-10 text-center flex flex-col items-center gap-2">
              <Radio size={28} className="text-[#00e5ff]" />
              <div className="text-sm font-semibold text-white">Ready for Telemetry Analysis</div>
              <p className="text-xs text-slate-400 max-w-md">
                Choose a NASA Telemanom benchmark channel, run the Simulated Demo, or upload a CSV/Parquet file (min. 30 rows), then click{' '}
                <strong className="text-white">RUN INFERENCE</strong>.
              </p>
            </div>
          )}

          {/* POPULATED DASHBOARD */}
          {apiData && overviewSummary && (
            <>
              {/* OVERVIEW & INDICATIVE PROTOTYPE SUMMARY (P2.2) */}
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
                <div className="bg-[#0A1628] border border-[#152338] rounded-lg p-3">
                  <div className="text-[10px] text-slate-400 uppercase">TELEMETRY & SOURCE</div>
                  <div className="text-white font-bold mt-1">{apiData.data_source.label}</div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    Labels: {overviewSummary.hasLabels ? 'Ground Truth Available' : 'Unlabelled (N/A)'}
                  </div>
                </div>

                <div className="bg-[#0A1628] border border-[#152338] rounded-lg p-3">
                  <div className="text-[10px] text-slate-400 uppercase">FLAGGED ANOMALIES & MAX SEV</div>
                  <div className="text-white font-bold mt-1">
                    {overviewSummary.anomalyCount} flagged · Max: <span className="text-pink-400">{overviewSummary.highestSeverity}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">Detector: {detectorType.split(' ')[0]} {detectorType.split(' ')[1] || ''}</div>
                </div>

                <div className="bg-[#0A1628] border border-[#152338] rounded-lg p-3 sm:col-span-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-400 uppercase">INDICATIVE PROTOTYPE HEALTH SCORE</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950/50 border border-amber-700 text-amber-300">
                      NOT OPERATIONAL CERTIFICATION
                    </span>
                  </div>
                  <div className="text-lg font-bold text-[#00e5ff] mt-1">{overviewSummary.indicativeScore} / 100</div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    Formula: 100 - min(65, flagged_count * 3 + high_severity_count * 10). Prototype heuristic only.
                  </div>
                </div>
              </div>

              {/* METRIC METHODOLOGY DISCLOSURE (Developer Note) */}
              <div className="text-[11px] font-mono text-slate-400 px-1">
                <span className="text-slate-300 font-semibold">Evaluation Basis:</span> Dataset ={' '}
                {apiData.data_source.label} · Split ={' '}
                {dataSourceMode === 'benchmark'
                  ? 'Official Telemanom train/test split'
                  : 'Chronological 60% train / 40% test split'}{' '}
                · Labels = {overviewSummary.hasLabels ? 'Ground truth present' : 'Unlabelled (N/A)'} · Method =
                Pointwise classification & contiguous sequence detection/delay.
              </div>

              {/* REAL EVALUATION METRICS ROW */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <MetricCard label="PRECISION" value={fmtPct(apiData.metrics.precision)} />
                <MetricCard label="RECALL" value={fmtPct(apiData.metrics.recall)} />
                <MetricCard label="F1 SCORE" value={fmtPct(apiData.metrics.f1)} highlight />
                <MetricCard label="FALSE POS RATE" value={fmtPct(apiData.metrics.fpr)} />
                <MetricCard
                  label="SEQ CAUGHT"
                  value={
                    apiData.metrics.detected_sequences !== null && apiData.metrics.detected_sequences !== undefined
                      ? `${apiData.metrics.detected_sequences} / ${apiData.metrics.total_sequences}`
                      : 'N/A'
                  }
                />
                <MetricCard
                  label="MEAN DELAY"
                  value={
                    apiData.metrics.mean_detection_delay !== null && apiData.metrics.mean_detection_delay !== 'N/A'
                      ? `${apiData.metrics.mean_detection_delay} steps`
                      : 'N/A'
                  }
                />
              </div>

              {/* TELEMETRY CHART */}
              {(activeTab === 'overview' || activeTab === 'anomaly') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white uppercase">Telemetry Signal & Anomaly Detection</h2>
                      <p className="text-[11px] text-slate-400 font-mono">
                        Observed signal vs. causal rolling baseline (last {chartData.length} timesteps)
                        {highlightedStep !== null && (
                          <span className="ml-2 text-amber-300">
                            · Highlighted around T+{highlightedStep}{' '}
                            <button
                              onClick={() => setHighlightedStep(null)}
                              className="underline text-[#00e5ff] ml-1 cursor-pointer"
                            >
                              Clear
                            </button>
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-[10px] font-mono text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 bg-[#00e5ff]" /> Observed
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 border-t border-dashed border-slate-400" /> Baseline
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-pink-500" /> Predicted Anomaly
                      </span>
                    </div>
                  </div>

                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                        <defs>
                          <linearGradient id="sigGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#00e5ff" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#00e5ff" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="2 2" stroke="#0E1A2B" vertical={false} />
                        <XAxis dataKey="step" stroke="#475569" fontSize={10} tickLine={false} />
                        <YAxis stroke="#475569" fontSize={10} tickLine={false} domain={['auto', 'auto']} />
                        <Tooltip content={<CustomTooltip />} />
                        {highlightRange && (
                          <ReferenceArea
                            x1={highlightRange.x1}
                            x2={highlightRange.x2}
                            fill="#f59e0b"
                            fillOpacity={0.18}
                            stroke="#f59e0b"
                            strokeOpacity={0.5}
                          />
                        )}
                        <Area type="monotone" dataKey="value" stroke="#00e5ff" strokeWidth={1.5} fill="url(#sigGrad)" />
                        <Line type="monotone" dataKey="baseline" stroke="#94a3b8" strokeDasharray="3 3" strokeWidth={1.2} dot={false} />
                        <Line type="monotone" dataKey="anomalyVal" stroke="#ec4899" strokeWidth={0} dot={{ r: 4, fill: '#ec4899' }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* LOWER PANELS: RCA + PREDICTIVE HEALTH + TRIAGE */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* ROOT CAUSE ANALYSIS (P1.3 & P1.4) */}
                {(activeTab === 'overview' || activeTab === 'rca') && (
                  <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between pb-2 border-b border-[#152338]">
                        <span className="text-xs font-semibold text-white uppercase">Root Cause Hypotheses</span>
                        <span className="text-[9px] font-mono text-amber-300 border border-amber-700 bg-amber-950/40 px-1.5 py-0.5 rounded uppercase">
                          HYPOTHESIS ONLY
                        </span>
                      </div>
                      <p className="text-[10px] text-amber-300/90 font-mono mt-2">{apiData.root_cause.disclaimer}</p>

                      <div className="mt-3">
                        <div className="text-[10px] text-slate-400 uppercase font-mono">Top Ranked Subsystem</div>
                        <div className="text-xs font-bold text-red-400 flex items-center gap-1.5 mt-1">
                          <AlertTriangle size={14} />
                          {apiData.root_cause.primary_suspect}
                        </div>
                      </div>

                      {apiData.root_cause.ranked_hypotheses?.length > 0 && (
                        <div className="mt-2.5 space-y-1">
                          {apiData.root_cause.ranked_hypotheses.slice(0, 3).map((h, i) => (
                            <div key={i} className="text-[10px] font-mono bg-[#081220] border border-[#152338] rounded px-2 py-1">
                              <span className="text-white font-semibold">#{i + 1} {h.subsystem}</span>
                              <span className="text-slate-400"> · {h.uncertainty}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <ul className="mt-2.5 space-y-1.5 text-[11px] font-mono text-slate-300">
                        {apiData.root_cause.evidence.map((ev, i) => (
                          <li key={i} className="bg-[#0A1628] border border-[#152338] rounded p-2">
                            {ev}
                          </li>
                        ))}
                      </ul>
                    {apiData.multi_channel?.is_multi_channel &&
                        apiData.multi_channel?.top_contributors?.length > 0 && (
                          <div className="mt-2.5 bg-[#081220] border border-[#152338] rounded p-2 text-[10px] font-mono space-y-1">
                            <div className="text-slate-400 uppercase">Channel Deviation Share (Multi-Channel)</div>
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
                            {apiData.multi_channel?.correlated_pairs?.length > 0 && (
                              <div className="text-slate-400 pt-0.5">
                                Co-occurrence:{' '}
                                {apiData.multi_channel.correlated_pairs
                                  .slice(0, 2)
                                  .map((p) => `${p.channels.join(' ↔ ')} (r=${p.correlation})`)
                                  .join(', ')}
                              </div>
                            )}
                          </div>
                        )}
                      {apiData.multi_channel?.caveat && (
                        <div className="mt-2 text-[10px] font-mono text-slate-400">
                          {apiData.multi_channel.caveat}
                        </div>
                      )}
                    </div>

                    <div className="mt-3 pt-2 border-t border-[#152338] text-[11px] text-cyan-300 font-mono">
                      {apiData.root_cause.triage_action}
                    </div>
                  </div>
                )}

                {/* PREDICTIVE HEALTH (P1.5) */}
                {(activeTab === 'overview' || activeTab === 'health') && (
                  <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between pb-2 border-b border-[#152338]">
                        <span className="text-xs font-semibold text-white uppercase">Predictive Health</span>
                        <div className="flex items-center gap-1.5">
                          {apiData.predictive_health.is_simulated && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded border text-amber-300 border-amber-700 bg-amber-950/40">
                              SIMULATED
                            </span>
                          )}
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                              apiData.predictive_health.available
                                ? 'text-emerald-300 border-emerald-700 bg-emerald-950/40'
                                : 'text-slate-400 border-slate-700 bg-slate-900'
                            }`}
                          >
                            {apiData.predictive_health.available ? 'COMPUTED' : 'UNAVAILABLE'}
                          </span>
                        </div>
                      </div>

                      <div className="mt-4 space-y-2.5 text-xs font-mono">
                        <div className="flex justify-between py-1 border-b border-[#0F1B2D]">
                          <span className="text-slate-400">Current Battery / SoC:</span>
                          <span className="text-white font-bold">{apiData.predictive_health.battery_level}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#0F1B2D]">
                          <span className="text-slate-400">Est. Time to Critical:</span>
                          <span className="text-amber-400 font-bold">{apiData.predictive_health.time_to_critical}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#0F1B2D]">
                          <span className="text-slate-400">Risk Classification:</span>
                          <span className="text-cyan-400 font-bold">{apiData.predictive_health.risk_level}</span>
                        </div>
                      </div>
                    </div>

                    <p className="mt-3 text-[10px] font-mono text-slate-400 bg-[#0A1628] border border-[#152338] rounded p-2">
                      Limitation: {apiData.predictive_health.limitation}
                    </p>
                  </div>
                )}

                {/* EVIDENCE-FIRST TRIAGE LOG WITH CHART HIGHLIGHTING (P1.2 & P2.3) */}
                {(activeTab === 'overview' || activeTab === 'alerts') && (
                  <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col">
                    <div className="flex items-center justify-between pb-2 border-b border-[#152338]">
                      <span className="text-xs font-semibold text-white uppercase">Evidence-First Anomaly Log</span>
                      <Clock size={14} className="text-[#00e5ff]" />
                    </div>

                    {apiData.triage_log.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center py-6 text-xs text-slate-400 gap-1.5">
                        <CheckCircle2 size={20} className="text-emerald-400" />
                        <span>No anomalies detected above threshold.</span>
                      </div>
                    ) : (
                      <div className="mt-2 space-y-2 max-h-72 overflow-y-auto pr-1 text-[11px] font-mono">
                        {apiData.triage_log.map((item, idx) => (
                          <div key={idx} className="bg-[#0A1628] border border-[#152338] rounded p-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-white font-bold">Timestep T+{item.timestep}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-950/60 border border-red-800 text-red-300">
                                {item.Severity || 'Anomaly'} · {item.Anomaly_Pattern || 'Pattern'} · Score {item.Anomaly_Score}
                              </span>
                            </div>
                            {item.Pattern_Evidence && (
                              <div className="text-[10px] text-amber-200/90">Pattern: {item.Pattern_Evidence}</div>
                            )}
                            {item.Supporting_Evidence && (
                              <div className="text-[10px] text-slate-400">Signals: {item.Supporting_Evidence}</div>
                            )}
                            <button
                              onClick={() => {
                                setHighlightedStep(Number(item.timestep));
                                setActiveTab('overview');
                              }}
                              className="inline-flex items-center gap-1 text-[10px] text-[#00e5ff] hover:underline pt-0.5 cursor-pointer"
                            >
                              <Crosshair size={11} />
                              <span>Highlight window on chart</span>
                            </button>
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
    </div>
  );
}

function MetricCard({ label, value, highlight }) {
  return (
    <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-3">
      <div className="text-[10px] font-mono text-slate-400 uppercase">{label}</div>
      <div className={`text-lg font-bold font-mono mt-1 ${highlight ? 'text-[#00e5ff]' : 'text-white'}`}>{value}</div>
    </div>
  );
}

function CustomTooltip({ active, payload }) {
  if (active && payload && payload.length) {
    const d = payload[0].payload;
    return (
      <div className="bg-[#0A1628] border border-[#1E3A5F] p-2.5 rounded-lg shadow-xl text-xs font-mono">
        <div className="text-slate-400 text-[10px] mb-1">{String(d.step)}</div>
        <div className="text-[#00e5ff] font-bold">Observed: {String(d.value)}</div>
        {d.baseline !== null && <div className="text-slate-300">Baseline: {String(d.baseline)}</div>}
        <div className="text-slate-300">Score: {String(d.score)}</div>
        {d.anomalyVal !== null && (
          <div className="text-pink-400 font-bold mt-1">
            Flagged: {String(d.severity)} ({String(d.pattern)})
          </div>
        )}
      </div>
    );
  }
  return null;
}
