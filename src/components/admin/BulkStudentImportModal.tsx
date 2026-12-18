import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { apiBlob, apiJson } from '../../lib/api';
import { escapeCsvCell, STUDENT_IMPORT_TEMPLATE_COLUMNS } from '../../shared/rules';
import type {
  StudentImportFieldKey,
  StudentImportMode,
  StudentImportPreviewResponse,
} from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface BulkStudentImportModalProps {
  onClose: () => void;
  onImported: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const BulkStudentImportModal: React.FC<BulkStudentImportModalProps> = ({
  onClose,
  onImported,
  onNotify,
}) => {
  const [fileName, setFileName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [remapping, setRemapping] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<StudentImportPreviewResponse | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, StudentImportFieldKey | ''>>({});
  const [importMode, setImportMode] = useState<StudentImportMode>('valid_only');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedCreds, setGeneratedCreds] = useState<
    Array<{ studentId: string; fullName: string; temporaryPassword: string }>
  >([]);

  const downloadTemplate = async (format: 'xlsx' | 'csv') => {
    try {
      const { blob, filename } = await apiBlob(`/api/admin/students/import/template?format=${format}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `balixa_student_import_template.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download template.', 'err');
    }
  };

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null);
    setGeneratedCreds([]);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<StudentImportPreviewResponse>('/api/admin/students/import/preview', {
        method: 'POST',
        body: fd,
      });
      setFileName(res.fileName);
      setPreview(res);
      setColumnMapping(res.suggestedMapping);
    } catch (err) {
      setPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse uploaded spreadsheet.');
    } finally {
      setUploading(false);
    }
  };

  const handleApplyMapping = async () => {
    if (!preview) return;
    setRemapping(true);
    setErrorMsg(null);
    try {
      const res = await apiJson<StudentImportPreviewResponse>('/api/admin/students/import/remap', {
        method: 'POST',
        body: JSON.stringify({
          fileName: preview.fileName,
          headers: preview.detectedHeaders,
          rawRows: preview.rows.map((r) => ({ rowNumber: r.rowNumber, cells: r.raw })),
          columnMapping,
        }),
      });
      setPreview(res);
      onNotify('Validation preview refreshed with updated column mapping.', 'ok');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remap columns.');
    } finally {
      setRemapping(false);
    }
  };

  const handleDownloadErrorReport = () => {
    if (!preview) return;
    const problemRows = preview.rows.filter((r) => r.errors.length > 0 || r.rowStatus === 'invalid' || r.rowStatus === 'duplicate');
    if (problemRows.length === 0) return;

    const headers = ['Row Number', 'Status', 'Student ID', 'Student Name', 'Email', 'Errors'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...problemRows.map((r) =>
        [
          String(r.rowNumber),
          r.rowStatus,
          r.normalized?.studentId || '',
          r.normalized?.fullName || '',
          r.normalized?.email || '',
          r.errors.join(' | '),
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import_error_report_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExecuteImport = async () => {
    if (!preview) return;
    setErrorMsg(null);
    setCommitting(true);
    try {
      const res = await apiJson<{
        ok: boolean;
        importedCount: number;
        updatedCount: number;
        skippedCount: number;
        failedCount: number;
        generatedCredentials: Array<{ studentId: string; fullName: string; temporaryPassword: string }>;
      }>('/api/admin/students/import/execute', {
        method: 'POST',
        body: JSON.stringify({
          fileName: preview.fileName,
          mode: importMode,
          rows: preview.rows,
        }),
      });
      onNotify(
        `Import complete: ${res.importedCount} added, ${res.updatedCount} updated, ${res.skippedCount} skipped.`,
        'ok'
      );
      onImported();
      if (res.generatedCredentials.length > 0) {
        setGeneratedCreds(res.generatedCredentials);
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute import.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-import-title"
        className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      >
        <div className="liquid-glass-floating bx-modal-enter w-full max-w-5xl rounded-3xl p-6 sm:p-8 my-auto space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 id="bulk-import-title" className="font-display text-xl font-bold text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
                Bulk Student Import (XLSX / CSV)
              </h2>
              <p className="text-xs text-[#BFC3C9] mt-1">
                Upload a spreadsheet, verify column mappings, inspect row-level validation, and import in a single atomic transaction.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close bulk import modal"
              className="neu-btn-secondary p-2 rounded-xl"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step 1: Template & File Upload */}
          {generatedCreds.length === 0 && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center neu-inset rounded-2xl p-4">
                <div className="lg:col-span-7 space-y-2">
                  <p className="text-xs font-semibold text-white">1. Upload Student Spreadsheet (.xlsx or .csv)</p>
                  <label className="flex items-center justify-center gap-2.5 px-4 py-4 rounded-xl border border-dashed border-white/25 hover:border-white/50 bg-white/[0.02] cursor-pointer text-xs text-[#F5F5F5]">
                    <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {uploading
                        ? 'Parsing & validating rows...'
                        : fileName
                          ? `Loaded: ${fileName} (click to replace)`
                          : 'Choose .xlsx or .csv file (max 15 MB / 5,000 rows)'}
                    </span>
                    <input
                      type="file"
                      accept=".xlsx,.csv"
                      className="sr-only"
                      disabled={uploading}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFileUpload(f);
                      }}
                    />
                  </label>
                </div>

                <div className="lg:col-span-5 space-y-2">
                  <p className="text-xs font-semibold text-white">Need the formatted template?</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => downloadTemplate('xlsx')}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Download Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadTemplate('csv')}
                      className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      CSV Template
                    </button>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="px-4 py-3 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {preview && (
                <div className="space-y-5">
                  {/* Column Mapping */}
                  <div className="neu-card-static rounded-2xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-white">2. Column Mapping</p>
                        <p className="text-[11px] text-[#BFC3C9]">
                          Verify how spreadsheet columns map to BALIXA STUDIO student fields.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={remapping}
                        onClick={handleApplyMapping}
                        className="neu-btn-secondary px-3.5 py-1.5 rounded-xl text-xs font-medium"
                      >
                        {remapping ? 'Re-validating...' : 'Re-validate Mapping'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5 max-h-40 overflow-y-auto pr-1">
                      {preview.detectedHeaders.map((hdr) => (
                        <div key={hdr} className="neu-inset rounded-xl p-2 space-y-1">
                          <p className="text-[11px] font-mono text-[#BFC3C9] truncate" title={hdr}>
                            {hdr}
                          </p>
                          <select
                            aria-label={`Map column ${hdr}`}
                            value={columnMapping[hdr] || ''}
                            onChange={(e) =>
                              setColumnMapping((prev) => ({
                                ...prev,
                                [hdr]: e.target.value as StudentImportFieldKey | '',
                              }))
                            }
                            className="neu-input w-full px-2 py-1 rounded-lg text-[11px]"
                          >
                            <option value="">-- Ignore --</option>
                            {STUDENT_IMPORT_TEMPLATE_COLUMNS.map((col) => (
                              <option key={col.key} value={col.key}>
                                {col.header} {col.required ? '*' : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Summary Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Rows', value: preview.totalRows, tone: 'text-white' },
                      { label: 'Valid New', value: preview.validNewCount, tone: 'text-white' },
                      { label: 'Existing Updates', value: preview.validUpdateCount, tone: 'text-[#D2D5DA]' },
                      { label: 'Duplicates', value: preview.duplicateCount, tone: 'text-amber-300' },
                      { label: 'Invalid Rows', value: preview.invalidCount, tone: 'text-red-300' },
                    ].map((stat) => (
                      <div key={stat.label} className="neu-inset rounded-xl p-3 text-center">
                        <p className={`font-mono text-lg font-bold tabular-nums ${stat.tone}`}>{stat.value}</p>
                        <p className="text-[11px] text-[#BFC3C9]">{stat.label}</p>
                      </div>
                    ))}
                  </div>

                  {/* Error & Validation Preview Table */}
                  <div className="liquid-glass rounded-2xl overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-black/30">
                      <span className="text-xs font-semibold text-white">
                        3. Validation Preview (showing {Math.min(preview.rows.length, 200)} of {preview.rows.length} rows)
                      </span>
                      {(preview.invalidCount > 0 || preview.duplicateCount > 0) && (
                        <button
                          type="button"
                          onClick={handleDownloadErrorReport}
                          className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px]"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          Download Error Report
                        </button>
                      )}
                    </div>
                    <div className="max-h-60 overflow-y-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-white/10 text-[#BFC3C9] bg-black/20">
                            <th className="px-3 py-2 font-medium">Row</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                            <th className="px-3 py-2 font-medium">Student ID</th>
                            <th className="px-3 py-2 font-medium">Name</th>
                            <th className="px-3 py-2 font-medium">Courses</th>
                            <th className="px-3 py-2 font-medium">Validation Notes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.rows.slice(0, 200).map((row) => (
                            <tr key={row.rowNumber} className="border-b border-white/5 last:border-b-0">
                              <td className="px-3 py-2 font-mono text-[#8E939B]">#{row.rowNumber}</td>
                              <td className="px-3 py-2 font-mono text-[11px]">
                                <span
                                  className={`px-2 py-0.5 rounded uppercase ${
                                    row.rowStatus === 'valid_new'
                                      ? 'bg-white text-black font-semibold'
                                      : row.rowStatus === 'valid_update'
                                        ? 'bg-white/15 text-white'
                                        : row.rowStatus === 'duplicate'
                                          ? 'bg-amber-500/20 text-amber-200'
                                          : 'bg-red-500/20 text-red-200'
                                  }`}
                                >
                                  {row.rowStatus.replace('_', ' ')}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono text-white">
                                {row.normalized?.studentId || 'Auto'}
                              </td>
                              <td className="px-3 py-2 text-white">
                                {row.normalized?.fullName || '—'}
                              </td>
                              <td className="px-3 py-2 text-[#BFC3C9] max-w-[180px] truncate">
                                {row.normalized?.assignedCourseTitles.join(', ') || 'None'}
                              </td>
                              <td className="px-3 py-2 text-[11px]">
                                {row.errors.length > 0 ? (
                                  <span className="text-red-300">{row.errors.join(' · ')}</span>
                                ) : row.warnings.length > 0 ? (
                                  <span className="text-[#BFC3C9]">{row.warnings.join(' · ')}</span>
                                ) : (
                                  <span className="text-[#8E939B]">Ready</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Import Mode Options */}
                  <div className="neu-card-static rounded-2xl p-4 space-y-3">
                    <p className="text-xs font-semibold text-white">4. Select Import Mode</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                      {(
                        [
                          ['valid_only', 'Import Valid Records Only', 'Adds valid new & updates valid existing; skips errors/duplicates'],
                          ['add_only', 'Add New Students Only', 'Requires 0 invalid rows; skips existing IDs'],
                          ['update_existing', 'Update Existing by ID', 'Requires 0 invalid rows; creates new & updates matching Student IDs'],
                          ['skip_duplicates', 'Add New & Skip Duplicates', 'Ignores duplicate/existing rows and imports clean new students'],
                        ] as Array<[StudentImportMode, string, string]>
                      ).map(([modeKey, label, desc]) => (
                        <label
                          key={modeKey}
                          className={`flex flex-col gap-1 p-3 rounded-xl cursor-pointer transition-all ${
                            importMode === modeKey ? 'neu-btn-primary' : 'neu-inset text-[#D2D5DA]'
                          }`}
                        >
                          <div className="flex items-center gap-2 font-semibold">
                            <input
                              type="radio"
                              name="import-mode"
                              checked={importMode === modeKey}
                              onChange={() => setImportMode(modeKey)}
                              className="accent-black"
                            />
                            <span>{label}</span>
                          </div>
                          <span className={`text-[10px] ${importMode === modeKey ? 'text-black/80' : 'text-[#8E939B]'}`}>
                            {desc}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-white/10">
                <button type="button" onClick={onClose} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">
                  Cancel Import
                </button>
                {preview && (
                  <button
                    type="button"
                    disabled={committing}
                    onClick={handleExecuteImport}
                    className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                  >
                    {committing ? 'Importing Students...' : 'Confirm & Import Students'}
                  </button>
                )}
              </div>
            </>
          )}

          {/* Auto-generated Credentials Summary after Import */}
          {generatedCreds.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-white">
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                <h3 className="font-display text-lg font-bold">
                  Auto-Generated Student Passwords ({generatedCreds.length})
                </h3>
              </div>
              <p className="text-xs text-[#BFC3C9]">
                Save or distribute these initial temporary passwords now. Students will be prompted to change them on first sign-in. Passwords are stored strictly as cryptographic hashes and will not be shown again.
              </p>
              <div className="max-h-64 overflow-y-auto neu-inset rounded-2xl p-3">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-[#BFC3C9]">
                      <th className="py-2 px-3">Student ID</th>
                      <th className="py-2 px-3">Full Name</th>
                      <th className="py-2 px-3">Temporary Password</th>
                    </tr>
                  </thead>
                  <tbody>
                    {generatedCreds.map((c) => (
                      <tr key={c.studentId} className="border-b border-white/5 last:border-b-0">
                        <td className="py-2 px-3 font-mono font-semibold text-white">{c.studentId}</td>
                        <td className="py-2 px-3 text-white">{c.fullName}</td>
                        <td className="py-2 px-3 font-mono text-[#F5F5F5]">{c.temporaryPassword}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const csv = [
                      'Student ID,Student Name,Temporary Password',
                      ...generatedCreds.map((c) =>
                        [c.studentId, c.fullName, c.temporaryPassword].map(escapeCsvCell).join(',')
                      ),
                    ].join('\n');
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `generated_student_credentials_${Date.now()}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download Credentials CSV
                </button>
                <button type="button" onClick={onClose} className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold">
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
