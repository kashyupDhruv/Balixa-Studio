import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Ban,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type { IdCardOrientation, IdCardTemplateKey, StudentIdCardItem } from '../../shared/types';
import { InstituteLogo } from '../BalixaLogo';
import { ModalPortal } from '../ModalPortal';

interface AdminIdCardStudioViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

interface StudentOption {
  id: number;
  student_id: string;
  full_name: string;
  phone: string | null;
  valid_until: string;
  status: string;
}

export const AdminIdCardStudioView: React.FC<AdminIdCardStudioViewProps> = ({ onNotify }) => {
  const [cards, setCards] = useState<StudentIdCardItem[]>([]);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Valid' | 'Expired' | 'Revoked'>('all');

  // Issue / Generator Form
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [templateKey, setTemplateKey] = useState<IdCardTemplateKey>('royal_gold');
  const [orientation, setOrientation] = useState<IdCardOrientation>('horizontal');
  const [validUntil, setValidUntil] = useState('');
  const [primaryCourseTitle, setPrimaryCourseTitle] = useState('');
  const [batchName, setBatchName] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [isReissue, setIsReissue] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Preview Card
  const [previewCard, setPreviewCard] = useState<StudentIdCardItem | null>(null);
  const [previewSide, setPreviewSide] = useState<'front' | 'back'>('front');
  const [previewQrUrl, setPreviewQrUrl] = useState('');
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  // Edit & Revoke Modals
  const [editTarget, setEditTarget] = useState<StudentIdCardItem | null>(null);
  const [editTemplate, setEditTemplate] = useState<IdCardTemplateKey>('royal_gold');
  const [editOrientation, setEditOrientation] = useState<IdCardOrientation>('horizontal');
  const [editCourse, setEditCourse] = useState('');
  const [editBatch, setEditBatch] = useState('');
  const [editValidUntil, setEditValidUntil] = useState('');
  const [editEmergency, setEditEmergency] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<StudentIdCardItem | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, sRes] = await Promise.all([
        apiJson<{ cards: StudentIdCardItem[] }>('/api/admin/id-cards'),
        apiJson<{ students: StudentOption[] }>('/api/admin/students'),
      ]);
      setCards(cRes.cards);
      setStudents(sRes.students);
      if (cRes.cards[0]) setPreviewCard((prev) => prev || cRes.cards[0]);
      if (!selectedStudentId && sRes.students[0]) {
        const s0 = sRes.students[0];
        setSelectedStudentId(String(s0.id));
        setValidUntil(s0.valid_until.slice(0, 10));
        setEmergencyContact(s0.phone || '');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Digital ID Card Studio.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, selectedStudentId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Generate QR & load photo for active preview card
  useEffect(() => {
    const token = previewCard?.verification_token;
    if (!token) {
      setPreviewQrUrl('');
      return;
    }
    const url = `${window.location.origin}/verify/student/${token}`;
    QRCode.toDataURL(url, { width: 220, margin: 1, color: { dark: '#142B50', light: '#FFFFFF' } })
      .then(setPreviewQrUrl)
      .catch(() => setPreviewQrUrl(''));
  }, [previewCard?.verification_token]);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    const rawUrl = previewCard?.photo_url;
    if (!rawUrl) {
      setPreviewPhotoUrl(null);
      return;
    }
    if (/^(data:|https?:\/\/)/i.test(rawUrl)) {
      setPreviewPhotoUrl(rawUrl);
      return;
    }
    apiBlob(rawUrl)
      .then(({ blob }) => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setPreviewPhotoUrl(objUrl);
      })
      .catch(() => {
        if (active) setPreviewPhotoUrl(null);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [previewCard?.photo_url]);

  const handleIssueCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId) return;
    setIssuing(true);
    try {
      const res = await apiJson<{ id: number; cardNumber: string }>('/api/admin/id-cards', {
        method: 'POST',
        body: JSON.stringify({
          studentId: Number(selectedStudentId),
          templateKey,
          orientation,
          validUntil: validUntil || undefined,
          primaryCourseTitle: primaryCourseTitle.trim() || undefined,
          batchName: batchName.trim() || undefined,
          emergencyContact: emergencyContact.trim() || undefined,
          isReissue,
        }),
      });
      onNotify(`Digital Student ID ${res.cardNumber} generated!`, 'ok');
      const updated = await apiJson<{ cards: StudentIdCardItem[] }>('/api/admin/id-cards');
      setCards(updated.cards);
      const created = updated.cards.find((c) => c.id === res.id);
      if (created) setPreviewCard(created);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to issue Student ID card.', 'err');
    } finally {
      setIssuing(false);
    }
  };

  const handleBulkGenerate = async () => {
    setBulkBusy(true);
    try {
      const res = await apiJson<{ generated: number; skipped: number }>('/api/admin/id-cards/bulk-generate', {
        method: 'POST',
        body: JSON.stringify({ templateKey, orientation, onlyMissing: true }),
      });
      onNotify(`Generated ${res.generated} ID card(s), skipped ${res.skipped} existing valid card(s).`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk generation failed.', 'err');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleDownloadPdf = async (card: StudentIdCardItem) => {
    try {
      const { blob, filename } = await apiBlob(`/api/admin/id-cards/${card.id}/pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${card.student_code || 'Student'}_ID_Card.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download CR80 PDF.', 'err');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      await apiJson(`/api/admin/id-cards/${editTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          templateKey: editTemplate,
          orientation: editOrientation,
          primaryCourseTitle: editCourse,
          batchName: editBatch,
          validUntil: editValidUntil,
          emergencyContact: editEmergency,
        }),
      });
      onNotify(`ID Card ${editTarget.card_number} updated.`, 'ok');
      setEditTarget(null);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update ID Card.', 'err');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await apiJson(`/api/admin/id-cards/${revokeTarget.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason || 'Revoked by administration' }),
      });
      onNotify(`ID Card ${revokeTarget.card_number} revoked.`, 'ok');
      setRevokeTarget(null);
      setRevokeReason('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to revoke ID card.', 'err');
    } finally {
      setRevoking(false);
    }
  };

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (statusFilter !== 'all' && c.display_status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.card_number.toLowerCase().includes(q) ||
        (c.student_code || '').toLowerCase().includes(q) ||
        (c.student_name || '').toLowerCase().includes(q) ||
        (c.primary_course_title || '').toLowerCase().includes(q)
      );
    });
  }, [cards, query, statusFilter]);

  const isVerticalPreview = (previewCard?.orientation || orientation) === 'vertical';
  const activeTpl = previewCard?.template_key || templateKey;
  const surfaceClass =
    activeTpl === 'royal_gold'
      ? 'bg-gradient-to-br from-[#142B50] via-[#102342] to-[#0B1930] text-white border-2 border-[#D6AD55]/70'
      : activeTpl === 'white_navy'
        ? 'bg-white text-[#252A32] border-2 border-[#142B50]'
        : 'bg-gradient-to-br from-[#FFFFFF] to-[#F6F5F1] text-[#252A32] border border-[#DDE1EA]';
  const strongTxt = activeTpl === 'royal_gold' ? 'text-white' : 'text-[#142B50]';
  const mutedTxt = activeTpl === 'royal_gold' ? 'text-white/75' : 'text-[#747B86]';

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Header */}
      <div className="neu-card-static rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#747B86]">
            CR80 SMART IDENTITY · QR VERIFIED
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-0.5">
            Student ID Card Studio
          </h1>
          <p className="text-sm text-[#747B86] mt-1">
            Issue horizontal or vertical digital ID cards, choose Royal Gold / White Navy / Minimal templates, bulk-generate missing IDs, and download CR80 print PDFs.
          </p>
        </div>

        <button
          type="button"
          disabled={bulkBusy}
          onClick={handleBulkGenerate}
          className="neu-btn-gold inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold shrink-0 disabled:opacity-50"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          {bulkBusy ? 'Generating...' : 'Bulk Generate Missing ID Cards'}
        </button>
      </div>

      {/* Studio Top Bento: Issue Form + Live Card Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleIssueCard} className="lg:col-span-6 neu-card-static rounded-3xl p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-[#142B50] flex items-center gap-2">
            <CreditCard className="w-4 h-4" aria-hidden="true" />
            Generate or Reissue Student ID Card
          </h2>

          <div>
            <label htmlFor="id-stu" className="block text-xs font-medium text-[#252A32] mb-1">
              Select Student *
            </label>
            <select
              id="id-stu"
              required
              value={selectedStudentId}
              onChange={(e) => {
                setSelectedStudentId(e.target.value);
                const found = students.find((s) => String(s.id) === e.target.value);
                if (found) {
                  setValidUntil(found.valid_until.slice(0, 10));
                  setEmergencyContact(found.phone || '');
                }
              }}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-xs"
            >
              <option value="">Choose student...</option>
              {students.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.student_id} — {s.full_name} ({s.status})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="id-tpl" className="block text-xs font-medium text-[#252A32] mb-1">
                Card Template
              </label>
              <select
                id="id-tpl"
                value={templateKey}
                onChange={(e) => setTemplateKey(e.target.value as IdCardTemplateKey)}
                className="neu-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="royal_gold">Royal Navy &amp; Gold</option>
                <option value="white_navy">Clean White &amp; Navy</option>
                <option value="minimal_premium">Minimal Ivory Premium</option>
              </select>
            </div>
            <div>
              <label htmlFor="id-ori" className="block text-xs font-medium text-[#252A32] mb-1">
                Orientation
              </label>
              <select
                id="id-ori"
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as IdCardOrientation)}
                className="neu-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="horizontal">Horizontal (85.6 × 54 mm)</option>
                <option value="vertical">Vertical (54 × 85.6 mm)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="id-course" className="block text-xs font-medium text-[#252A32] mb-1">
                Course Title Override (blank = primary)
              </label>
              <input
                id="id-course"
                type="text"
                value={primaryCourseTitle}
                onChange={(e) => setPrimaryCourseTitle(e.target.value)}
                placeholder="Auto-detected from enrollment"
                className="neu-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label htmlFor="id-batch" className="block text-xs font-medium text-[#252A32] mb-1">
                Batch Label (optional)
              </label>
              <input
                id="id-batch"
                type="text"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="e.g. Morning Batch A"
                className="neu-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="id-valid" className="block text-xs font-medium text-[#252A32] mb-1">
                Valid Until
              </label>
              <input
                id="id-valid"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="id-emerg" className="block text-xs font-medium text-[#252A32] mb-1">
                Emergency Contact
              </label>
              <input
                id="id-emerg"
                type="text"
                value={emergencyContact}
                onChange={(e) => setEmergencyContact(e.target.value)}
                className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#252A32] cursor-pointer">
            <input
              type="checkbox"
              checked={isReissue}
              onChange={(e) => setIsReissue(e.target.checked)}
              className="accent-[#142B50]"
            />
            Mark previous valid card as Reissued
          </label>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={issuing}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              {issuing ? 'Generating...' : 'Generate Student ID Card'}
            </button>
          </div>
        </form>

        {/* Live Card Preview */}
        <div className="lg:col-span-6 neu-card-static rounded-3xl p-6 flex flex-col items-center gap-4">
          <div className="w-full flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#142B50]">
              {previewCard ? `Preview: ${previewCard.card_number}` : 'Card Preview'}
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewSide((s) => (s === 'front' ? 'back' : 'front'))}
                className="neu-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                {previewSide === 'front' ? 'Show Back (QR)' : 'Show Front'}
              </button>
              {previewCard && (
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(previewCard)}
                  className="neu-btn-primary inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  CR80 PDF
                </button>
              )}
            </div>
          </div>

          {previewCard ? (
            <div
              className={`w-full ${
                isVerticalPreview ? 'max-w-[290px] min-h-[430px]' : 'max-w-[460px] min-h-[280px]'
              } rounded-3xl shadow-xl overflow-hidden flex flex-col justify-between ${surfaceClass}`}
            >
              {previewSide === 'front' ? (
                <>
                  <div
                    className={`px-4 py-3 flex items-center justify-between gap-2 ${
                      activeTpl === 'white_navy'
                        ? 'bg-[#142B50] text-white border-b-2 border-[#D6AD55]'
                        : activeTpl === 'royal_gold'
                          ? 'border-b border-[#D6AD55]/35 bg-[#0B1930]/60'
                          : 'border-b border-[#DDE1EA] bg-[#F6F5F1]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <InstituteLogo size={30} />
                      <div className="min-w-0">
                        <p className="font-display text-xs font-bold leading-tight truncate">BRIGHT FUTURE</p>
                        <p className={`text-[9px] uppercase tracking-wider ${activeTpl === 'minimal_premium' ? 'text-[#747B86]' : 'text-[#D6AD55]'}`}>
                          Computer Training Centre
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold uppercase bg-[#D6AD55] text-[#0B1930]">
                      {previewCard.display_status || previewCard.status}
                    </span>
                  </div>

                  <div className={`p-4 flex-1 flex ${isVerticalPreview ? 'flex-col items-center text-center gap-3' : 'items-center gap-4'}`}>
                    <div
                      className={`${
                        isVerticalPreview ? 'w-24 h-28' : 'w-20 h-24'
                      } rounded-2xl overflow-hidden shrink-0 border-2 ${
                        activeTpl === 'royal_gold' ? 'border-[#D6AD55]/70 bg-[#1A3664]' : 'border-[#142B50]/25 bg-[#F1F2F6]'
                      } flex items-center justify-center`}
                    >
                      {previewPhotoUrl ? (
                        <img src={previewPhotoUrl} alt={previewCard.student_name} className="w-full h-full object-cover" />
                      ) : (
                        <User className={`w-7 h-7 ${mutedTxt}`} aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <h3 className={`font-display text-base font-bold truncate ${strongTxt}`}>
                        {previewCard.student_name}
                      </h3>
                      <p className={`font-mono text-xs font-bold ${strongTxt}`}>{previewCard.student_code}</p>
                      <p className={`text-xs font-medium truncate ${strongTxt}`}>{previewCard.primary_course_title}</p>
                      {previewCard.batch_name && (
                        <p className={`text-[11px] truncate ${mutedTxt}`}>Batch: {previewCard.batch_name}</p>
                      )}
                    </div>
                  </div>

                  <div
                    className={`px-4 py-2.5 flex items-center justify-between text-[10px] font-mono border-t ${
                      activeTpl === 'royal_gold'
                        ? 'border-[#D6AD55]/30 bg-[#0B1930]/50 text-white/80'
                        : 'border-[#DDE1EA] bg-[#F6F5F1] text-[#747B86]'
                    }`}
                  >
                    <span>Issued: {formatDateShort(previewCard.issue_date)}</span>
                    <span>Valid Until: {formatDateShort(previewCard.valid_until)}</span>
                  </div>
                </>
              ) : (
                <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between border-b border-current/15 pb-2">
                    <p className={`font-display text-xs font-bold ${strongTxt}`}>
                      Bright Future Computer Training Centre
                    </p>
                    <QrCode className="w-4 h-4 text-[#D6AD55]" aria-hidden="true" />
                  </div>
                  <div className="flex items-center gap-4 justify-center flex-1">
                    <div className="p-2 rounded-xl bg-white border border-[#DDE1EA] shrink-0">
                      {previewQrUrl ? (
                        <img src={previewQrUrl} alt="Card QR code" className="w-24 h-24" />
                      ) : (
                        <div className="w-24 h-24 flex items-center justify-center text-xs text-[#747B86]">QR</div>
                      )}
                    </div>
                    <div className="text-[11px] space-y-1">
                      <p className={`font-semibold ${strongTxt}`}>Scan to Verify ID Card</p>
                      <p className={mutedTxt}>Card #{previewCard.card_number}</p>
                      <p className={mutedTxt}>Helpline: {previewCard.emergency_contact || '9992369151'}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-10 text-center text-xs text-[#747B86]">
              Generate or click any issued ID card below to inspect live front/back preview.
            </div>
          )}
        </div>
      </div>

      {/* Issued ID Cards Register */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="neu-inset inline-flex items-center gap-1 p-1 rounded-xl w-fit">
            {(['all', 'Valid', 'Expired', 'Revoked'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  statusFilter === st ? 'neu-btn-primary font-semibold' : 'text-[#747B86] hover:text-[#142B50]'
                }`}
              >
                {st === 'all' ? 'All Cards' : st}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-[#747B86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search card #, student ID, name..."
              className="neu-input w-full sm:w-64 pl-9 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>

        <div className="neu-card-static rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#747B86]">Loading issued ID cards...</div>
          ) : filteredCards.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#747B86]">No ID cards match this filter.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-[#DDE1EA] bg-[#F1F2F6] text-[#747B86]">
                    <th className="px-4 py-3 font-medium">Card #</th>
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Course &amp; Template</th>
                    <th className="px-4 py-3 font-medium">Validity</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE1EA]">
                  {filteredCards.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => setPreviewCard(c)}
                      className={`cursor-pointer hover:bg-[#F6F5F1] ${previewCard?.id === c.id ? 'bg-[#F6F5F1]' : ''}`}
                    >
                      <td className="px-4 py-3 font-mono font-bold text-[#142B50]">{c.card_number}</td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#142B50]">{c.student_name}</p>
                        <p className="font-mono text-[11px] text-[#747B86]">{c.student_code}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-[#252A32] font-medium truncate max-w-[200px]">{c.primary_course_title}</p>
                        <p className="font-mono text-[10px] text-[#747B86] uppercase">
                          {c.template_key.replace('_', ' ')} · {c.orientation}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#747B86]">
                        {formatDateShort(c.issue_date)} → {formatDateShort(c.valid_until)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase ${
                            c.display_status === 'Valid'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : c.display_status === 'Expired'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          {c.display_status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(c)}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const url = `${window.location.origin}/verify/student/${c.verification_token}`;
                            await navigator.clipboard.writeText(url).catch(() => {});
                            onNotify('Verification link copied.', 'ok');
                          }}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          QR URL
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditTarget(c);
                            setEditTemplate(c.template_key);
                            setEditOrientation(c.orientation);
                            setEditCourse(c.primary_course_title);
                            setEditBatch(c.batch_name || '');
                            setEditValidUntil(c.valid_until.slice(0, 10));
                            setEditEmergency(c.emergency_contact || '');
                          }}
                          className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                        >
                          <Edit3 className="w-3 h-3" aria-hidden="true" />
                          Edit
                        </button>
                        {c.status !== 'revoked' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeTarget(c);
                              setRevokeReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                          >
                            <Ban className="w-3 h-3" aria-hidden="true" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Edit ID Card Modal */}
      {editTarget && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveEdit} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <h3 className="font-display text-lg font-bold text-[#142B50]">Edit ID Card · {editTarget.card_number}</h3>
                <button type="button" onClick={() => setEditTarget(null)} className="neu-btn-secondary p-1.5 rounded-xl">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Template</label>
                  <select value={editTemplate} onChange={(e) => setEditTemplate(e.target.value as IdCardTemplateKey)} className="neu-input w-full px-3 py-2 rounded-xl text-xs">
                    <option value="royal_gold">Royal Navy &amp; Gold</option>
                    <option value="white_navy">White &amp; Navy</option>
                    <option value="minimal_premium">Minimal Premium</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Orientation</label>
                  <select value={editOrientation} onChange={(e) => setEditOrientation(e.target.value as IdCardOrientation)} className="neu-input w-full px-3 py-2 rounded-xl text-xs">
                    <option value="horizontal">Horizontal</option>
                    <option value="vertical">Vertical</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Course Title</label>
                <input type="text" value={editCourse} onChange={(e) => setEditCourse(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Batch</label>
                  <input type="text" value={editBatch} onChange={(e) => setEditBatch(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Valid Until</label>
                  <input type="date" value={editValidUntil} onChange={(e) => setEditValidUntil(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Emergency Contact</label>
                <input type="text" value={editEmergency} onChange={(e) => setEditEmergency(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditTarget(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={savingEdit} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Revoke ID Card Modal */}
      {revokeTarget && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleRevoke} className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
              <h3 className="font-display text-lg font-bold text-[#142B50]">
                Revoke ID Card · {revokeTarget.card_number}
              </h3>
              <p className="text-xs text-[#747B86]">
                Scanning the QR verification link on this card will immediately show <strong>Revoked</strong>.
              </p>
              <input
                type="text"
                required
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Reason (e.g. Card lost / Misuse / Course cancelled)..."
                className="neu-input w-full px-3.5 py-2.5 rounded-xl text-xs"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRevokeTarget(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={revoking} className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700">
                  {revoking ? 'Revoking...' : 'Confirm Revoke'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
