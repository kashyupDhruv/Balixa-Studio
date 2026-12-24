import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Image as ImageIcon,
  Inbox,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type {
  AdditionalCourseItem,
  AdmissionEnquiryItem,
  AdmissionEnquiryStatus,
  GalleryItem,
  InstituteSiteConfig,
} from '../../shared/types';
import { ModalPortal } from '../ModalPortal';

interface AdminOperationsViewProps {
  adminRole?: string;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
  onConvertEnquiry?: (enq: AdmissionEnquiryItem) => void;
  onSiteUpdated?: () => void;
}

type OpsTab = 'enquiries' | 'additional_courses' | 'gallery_branches' | 'site_staff' | 'reports';

interface StaffRow {
  id: number;
  email: string;
  name: string;
  role: string;
  status: 'active' | 'inactive';
  created_at: string;
}

interface ReportsPayload {
  studentsByStatus: { active: number; inactive: number; archived: number; total: number };
  courseWiseEnrollment: Array<{
    id: number;
    title: string;
    estimated_duration: string;
    enrolled_count: number;
    completed_count: number;
  }>;
  enquiriesByStatus: Array<{ status: string; cnt: number }>;
  idCardStats: { valid_cards: number; revoked_cards: number; reissued_cards: number };
  validCertificatesCount: number;
  feeCollectedInr?: number;
  noteSalesInr: number;
}

export const AdminOperationsView: React.FC<AdminOperationsViewProps> = ({
  adminRole,
  onNotify,
  onConvertEnquiry,
  onSiteUpdated,
}) => {
  const isSuperAdmin = adminRole === 'super_admin';
  const [tab, setTab] = useState<OpsTab>('enquiries');

  // --- Enquiries CRM ---
  const [enquiries, setEnquiries] = useState<AdmissionEnquiryItem[]>([]);
  const [enqFilter, setEnqFilter] = useState('all');
  const [enqQuery, setEnqQuery] = useState('');
  const [enqDrafts, setEnqDrafts] = useState<
    Record<number, { status: AdmissionEnquiryStatus; assignedTo: string; followUpNotes: string }>
  >({});
  const [savingEnqId, setSavingEnqId] = useState<number | null>(null);

  // --- Additional Courses ---
  const [addlCourses, setAddlCourses] = useState<AdditionalCourseItem[]>([]);
  const [addlModal, setAddlModal] = useState<{ item?: AdditionalCourseItem } | null>(null);
  const [acTitle, setAcTitle] = useState('');
  const [acDesc, setAcDesc] = useState('');
  const [acDur, setAcDur] = useState('3 Months');
  const [acElig, setAcElig] = useState('10th / 12th / Graduate');
  const [acFee, setAcFee] = useState('');
  const [acHighlights, setAcHighlights] = useState('');
  const [acPublished, setAcPublished] = useState(true);
  const [savingAc, setSavingAc] = useState(false);

  // --- Gallery ---
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [galTitle, setGalTitle] = useState('');
  const [galCategory, setGalCategory] = useState<GalleryItem['category']>('Institute');
  const [galCaption, setGalCaption] = useState('');
  const [galFile, setGalFile] = useState<File | null>(null);
  const [uploadingGal, setUploadingGal] = useState(false);

  // --- Site Config & Staff ---
  const [site, setSite] = useState<InstituteSiteConfig | null>(null);
  const [savingSite, setSavingSite] = useState(false);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'admin' | 'instructor' | 'super_admin'>('admin');
  const [staffPassword, setStaffPassword] = useState('');
  const [addingStaff, setAddingStaff] = useState(false);

  // --- Reports ---
  const [reports, setReports] = useState<ReportsPayload | null>(null);

  const loadEnquiries = useCallback(async () => {
    try {
      const params = new URLSearchParams({ status: enqFilter });
      if (enqQuery.trim()) params.set('q', enqQuery.trim());
      const res = await apiJson<{ enquiries: AdmissionEnquiryItem[] }>(`/api/admin/admissions?${params.toString()}`);
      setEnquiries(res.enquiries);
      const next: Record<number, { status: AdmissionEnquiryStatus; assignedTo: string; followUpNotes: string }> = {};
      res.enquiries.forEach((e) => {
        next[e.id] = {
          status: e.status,
          assignedTo: e.assigned_to || '',
          followUpNotes: e.follow_up_notes || '',
        };
      });
      setEnqDrafts(next);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load enquiries.', 'err');
    }
  }, [enqFilter, enqQuery, onNotify]);

  const loadAdditionalCourses = useCallback(async () => {
    try {
      const res = await apiJson<{ additionalCourses: AdditionalCourseItem[] }>('/api/admin/additional-courses');
      setAddlCourses(res.additionalCourses);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load diploma programs.', 'err');
    }
  }, [onNotify]);

  const loadGalleryAndBranches = useCallback(async () => {
    try {
      const gRes = await apiJson<{ gallery: GalleryItem[] }>('/api/admin/gallery');
      setGallery(gRes.gallery);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load campus gallery.', 'err');
    }
  }, [onNotify]);

  const loadSiteAndStaff = useCallback(async () => {
    try {
      const [sRes, stRes] = await Promise.all([
        apiJson<{ site: InstituteSiteConfig }>('/api/admin/site-config'),
        apiJson<{ staff: StaffRow[] }>('/api/admin/staff'),
      ]);
      setSite(sRes.site);
      setStaff(stRes.staff);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load site configuration.', 'err');
    }
  }, [onNotify]);

  const loadReports = useCallback(async () => {
    try {
      const res = await apiJson<ReportsPayload>('/api/admin/reports');
      setReports(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load reports.', 'err');
    }
  }, [onNotify]);

  useEffect(() => {
    if (tab === 'enquiries') loadEnquiries();
    else if (tab === 'additional_courses') loadAdditionalCourses();
    else if (tab === 'gallery_branches') loadGalleryAndBranches();
    else if (tab === 'site_staff') loadSiteAndStaff();
    else if (tab === 'reports') loadReports();
  }, [tab, loadEnquiries, loadAdditionalCourses, loadGalleryAndBranches, loadSiteAndStaff, loadReports]);

  const downloadFromApi = async (url: string, fallback: string) => {
    try {
      const { blob, filename } = await apiBlob(url);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename || fallback;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed.', 'err');
    }
  };

  const handleSaveEnquiry = async (id: number) => {
    const draft = enqDrafts[id];
    if (!draft) return;
    setSavingEnqId(id);
    try {
      await apiJson(`/api/admin/admissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      });
      onNotify('Enquiry updated.', 'ok');
      await loadEnquiries();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update enquiry.', 'err');
    } finally {
      setSavingEnqId(null);
    }
  };

  const handleSaveAddlCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAc(true);
    try {
      const payload = {
        title: acTitle,
        shortDescription: acDesc,
        durationText: acDur,
        eligibility: acElig,
        feeInfo: acFee,
        syllabusHighlights: acHighlights
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        isPublished: acPublished,
      };
      if (addlModal?.item) {
        await apiJson(`/api/admin/additional-courses/${addlModal.item.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Diploma program updated.', 'ok');
      } else {
        await apiJson('/api/admin/additional-courses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Diploma program created.', 'ok');
      }
      setAddlModal(null);
      await loadAdditionalCourses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save program.', 'err');
    } finally {
      setSavingAc(false);
    }
  };

  const handleUploadGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!galFile) {
      onNotify('Select an image file first.', 'err');
      return;
    }
    setUploadingGal(true);
    try {
      const fd = new FormData();
      fd.append('image', galFile);
      fd.append('title', galTitle || 'Campus Moment');
      fd.append('category', galCategory);
      fd.append('caption', galCaption);
      fd.append('isPublished', 'true');
      await apiJson('/api/admin/gallery', { method: 'POST', body: fd });
      setGalTitle('');
      setGalCaption('');
      setGalFile(null);
      onNotify('Gallery photo uploaded.', 'ok');
      await loadGalleryAndBranches();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to upload photo.', 'err');
    } finally {
      setUploadingGal(false);
    }
  };

  const handleSaveSiteConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setSavingSite(true);
    try {
      const res = await apiJson<{ site: InstituteSiteConfig }>('/api/admin/site-config', {
        method: 'PUT',
        body: JSON.stringify({ site }),
      });
      setSite(res.site);
      onNotify('Institute site configuration saved.', 'ok');
      onSiteUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save site config.', 'err');
    } finally {
      setSavingSite(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingStaff(true);
    try {
      await apiJson('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          role: staffRole,
          password: staffPassword,
        }),
      });
      setStaffName('');
      setStaffEmail('');
      setStaffPassword('');
      onNotify('Staff account created.', 'ok');
      await loadSiteAndStaff();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create staff account.', 'err');
    } finally {
      setAddingStaff(false);
    }
  };

  return (
    <div className="space-y-6 bx-panel-enter">
      <div className="neu-card-static rounded-3xl p-6 sm:p-8">
        <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#747B86]">
          INSTITUTE OPERATIONS &amp; PUBLIC WEBSITE CMS
        </p>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-0.5">
          Enquiries, Programs, Gallery &amp; Reports
        </h1>
        <p className="text-sm text-[#747B86] mt-1">
          Convert prospective student enquiries, manage diploma programs, curate the campus gallery, update website details, and manage staff roles.
        </p>
      </div>

      <div className="neu-inset inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl">
        {(
          [
            { id: 'enquiries', label: 'Enquiries CRM', icon: Inbox },
            { id: 'additional_courses', label: 'Diploma / Addl. Courses', icon: BookMarked },
            { id: 'gallery_branches', label: 'Campus Gallery', icon: Building2 },
            { id: 'site_staff', label: 'Website & Staff', icon: Settings },
            { id: 'reports', label: 'Reports & Exports', icon: BarChart3 },
          ] as Array<{ id: OpsTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs transition-all ${
                active ? 'neu-btn-primary font-semibold' : 'text-[#252A32] hover:bg-white/70 font-medium'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ENQUIRIES CRM */}
      {tab === 'enquiries' && (
        <div className="space-y-4">
          <div className="neu-card-static rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter enquiries by status"
                value={enqFilter}
                onChange={(e) => setEnqFilter(e.target.value)}
                className="neu-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="all">All Enquiries</option>
                <option value="New">New</option>
                <option value="Contacted">Contacted</option>
                <option value="Interested">Interested</option>
                <option value="Follow-up Required">Follow-up Required</option>
                <option value="Admitted">Admitted</option>
                <option value="Not Interested">Not Interested</option>
              </select>
              <div className="relative">
                <Search className="w-4 h-4 text-[#747B86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={enqQuery}
                  onChange={(e) => setEnqQuery(e.target.value)}
                  placeholder="Search name, mobile, course..."
                  className="neu-input w-56 pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => downloadFromApi('/api/admin/admissions/export', 'BrightFuture_Admissions_Enquiries.xlsx')}
              className="neu-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              Export Excel
            </button>
          </div>

          <div className="space-y-3">
            {enquiries.length === 0 ? (
              <div className="neu-card-static rounded-2xl p-8 text-center text-xs text-[#747B86]">
                No admission enquiries match this filter.
              </div>
            ) : (
              enquiries.map((enq) => {
                const draft = enqDrafts[enq.id] || {
                  status: enq.status,
                  assignedTo: enq.assigned_to || '',
                  followUpNotes: enq.follow_up_notes || '',
                };
                return (
                  <div key={enq.id} className="neu-card-static rounded-2xl p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-base font-bold text-[#142B50]">{enq.student_name}</span>
                          <span className="font-mono font-semibold text-[#252A32]">{enq.mobile}</span>
                          {enq.is_duplicate === 1 && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-mono text-[10px]">
                              Possible Duplicate
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-[#142B50]/10 text-[#142B50] font-mono text-[10px] font-semibold">
                            {enq.status}
                          </span>
                        </div>
                        <p className="text-[#747B86] mt-0.5">
                          Course: <strong className="text-[#252A32]">{enq.interested_course}</strong>
                          {enq.preferred_branch ? ` · Branch: ${enq.preferred_branch}` : ''}
                          {enq.qualification ? ` · Qual: ${enq.qualification}` : ''}
                          {` · ${formatDateShort(enq.created_at)}`}
                        </p>
                        {enq.message && <p className="text-[#252A32] mt-1">{enq.message}</p>}
                      </div>

                      {onConvertEnquiry && enq.status !== 'Admitted' && (
                        <button
                          type="button"
                          onClick={() => onConvertEnquiry(enq)}
                          className="neu-btn-gold inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shrink-0"
                        >
                          <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                          Convert to Admission
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center pt-2 border-t border-[#DDE1EA]">
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          setEnqDrafts((prev) => ({
                            ...prev,
                            [enq.id]: { ...draft, status: e.target.value as AdmissionEnquiryStatus },
                          }))
                        }
                        className="neu-input sm:col-span-3 px-2.5 py-1.5 rounded-lg text-xs"
                      >
                        <option value="New">New</option>
                        <option value="Contacted">Contacted</option>
                        <option value="Interested">Interested</option>
                        <option value="Follow-up Required">Follow-up Required</option>
                        <option value="Admitted">Admitted</option>
                        <option value="Not Interested">Not Interested</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Counselor assigned"
                        value={draft.assignedTo}
                        onChange={(e) =>
                          setEnqDrafts((prev) => ({ ...prev, [enq.id]: { ...draft, assignedTo: e.target.value } }))
                        }
                        className="neu-input sm:col-span-3 px-2.5 py-1.5 rounded-lg text-xs"
                      />
                      <input
                        type="text"
                        placeholder="Follow-up call notes..."
                        value={draft.followUpNotes}
                        onChange={(e) =>
                          setEnqDrafts((prev) => ({ ...prev, [enq.id]: { ...draft, followUpNotes: e.target.value } }))
                        }
                        className="neu-input sm:col-span-4 px-2.5 py-1.5 rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        disabled={savingEnqId === enq.id}
                        onClick={() => handleSaveEnquiry(enq.id)}
                        className="neu-btn-primary sm:col-span-2 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
                      >
                        {savingEnqId === enq.id ? 'Saving...' : 'Save Note'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DIPLOMA / ADDITIONAL COURSES */}
      {tab === 'additional_courses' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#747B86]">
              Public career diplomas &amp; job-ready programs (ADCA, DCA, Tally Prime, CCC, O-Level, DTP, Excel).
            </p>
            <button
              type="button"
              onClick={() => {
                setAcTitle('');
                setAcDesc('');
                setAcDur('3 Months');
                setAcElig('10th / 12th Pass');
                setAcFee('Call 9992369151 for current batch schedule');
                setAcHighlights('');
                setAcPublished(true);
                setAddlModal({});
              }}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Program
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {addlCourses.map((ac) => (
              <div key={ac.id} className="neu-card rounded-2xl p-5 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-[#142B50]/10 text-[#142B50]">
                      {ac.duration_text}
                    </span>
                    <span className="font-mono text-[10px] text-[#747B86]">
                      {ac.is_published === 1 ? 'Published' : 'Hidden'}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-bold text-[#142B50]">{ac.title}</h3>
                  <p className="text-xs text-[#747B86] line-clamp-3">{ac.short_description}</p>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#DDE1EA]">
                  <button
                    type="button"
                    onClick={() => {
                      setAcTitle(ac.title);
                      setAcDesc(ac.short_description);
                      setAcDur(ac.duration_text);
                      setAcElig(ac.eligibility);
                      setAcFee(ac.fee_info);
                      setAcHighlights((ac.syllabus_highlights || []).join('\n'));
                      setAcPublished(ac.is_published === 1);
                      setAddlModal({ item: ac });
                    }}
                    className="neu-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px]"
                  >
                    <Edit3 className="w-3 h-3" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiJson(`/api/admin/additional-courses/${ac.id}`, { method: 'DELETE' });
                      onNotify('Program deleted.', 'ok');
                      await loadAdditionalCourses();
                    }}
                    className="p-1.5 rounded-lg text-red-700 hover:bg-red-50"
                    aria-label={`Delete ${ac.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: CAMPUS GALLERY */}
      {tab === 'gallery_branches' && (
        <div className="space-y-6">
          {/* Gallery */}
          <section className="neu-card-static rounded-3xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-[#142B50] flex items-center gap-2">
              <ImageIcon className="w-4 h-4" aria-hidden="true" />
              Institute Gallery ({gallery.length})
            </h2>
            <form onSubmit={handleUploadGallery} className="neu-inset rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-[#252A32] mb-1">Photo Title</label>
                <input type="text" required value={galTitle} onChange={(e) => setGalTitle(e.target.value)} placeholder="Computer Lab Session" className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-[#252A32] mb-1">Category</label>
                <select value={galCategory} onChange={(e) => setGalCategory(e.target.value as GalleryItem['category'])} className="neu-input w-full px-2.5 py-2 rounded-xl text-xs">
                  <option value="Institute">Institute</option>
                  <option value="Classroom">Classroom</option>
                  <option value="Lab">Lab</option>
                  <option value="Events">Events</option>
                  <option value="Student Activities">Student Activities</option>
                  <option value="Approved Projects">Approved Projects</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-[#252A32] mb-1">Caption</label>
                <input type="text" value={galCaption} onChange={(e) => setGalCaption(e.target.value)} placeholder="Optional caption..." className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label className="neu-btn-secondary flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="truncate">{galFile ? galFile.name : 'Choose Image'}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setGalFile(e.target.files?.[0] || null)} />
                </label>
              </div>
              <button type="submit" disabled={uploadingGal} className="neu-btn-primary sm:col-span-2 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50">
                {uploadingGal ? 'Uploading...' : 'Upload Photo'}
              </button>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {gallery.map((g) => (
                <div key={g.id} className="neu-inset rounded-2xl overflow-hidden flex flex-col">
                  <img src={g.image_url} alt={g.title} className="h-36 w-full object-cover bg-[#EDEEF1]" />
                  <div className="p-3 space-y-2 flex-1 flex flex-col justify-between text-xs">
                    <div>
                      <p className="font-semibold text-[#142B50] truncate">{g.title}</p>
                      <p className="text-[10px] font-mono text-[#747B86]">{g.category}</p>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiJson(`/api/admin/gallery/${g.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isPublished: g.is_published === 0 }),
                          });
                          await loadGalleryAndBranches();
                        }}
                        className="neu-btn-secondary inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px]"
                      >
                        {g.is_published === 1 ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        {g.is_published === 1 ? 'Public' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiJson(`/api/admin/gallery/${g.id}`, { method: 'DELETE' });
                          onNotify('Photo removed.', 'ok');
                          await loadGalleryAndBranches();
                        }}
                        className="text-red-700 hover:bg-red-50 p-1 rounded-lg"
                        aria-label={`Delete ${g.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

        </div>
      )}

      {/* TAB 4: WEBSITE CONFIG & STAFF */}
      {tab === 'site_staff' && (
        <div className="space-y-6">
          {site && (
            <form onSubmit={handleSaveSiteConfig} className="neu-card-static rounded-3xl p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <h2 className="font-display text-lg font-bold text-[#142B50] flex items-center gap-2">
                  <Globe className="w-4 h-4" aria-hidden="true" />
                  Institute Details &amp; Public Content
                </h2>
                <button type="submit" disabled={savingSite} className="neu-btn-primary px-5 py-2 rounded-xl text-xs font-semibold">
                  {savingSite ? 'Saving...' : 'Save Website Settings'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Institute Name</label>
                  <input type="text" value={site.institute_name} onChange={(e) => setSite({ ...site, institute_name: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Contact Helpline Phone</label>
                  <input type="text" value={site.contact_phone} onChange={(e) => setSite({ ...site, contact_phone: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Student ID Prefix</label>
                  <input type="text" value={site.student_id_prefix} onChange={(e) => setSite({ ...site, student_id_prefix: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs font-mono uppercase" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Tagline</label>
                <input type="text" value={site.tagline} onChange={(e) => setSite({ ...site, tagline: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">About Us Introduction</label>
                  <textarea rows={3} value={site.about_intro} onChange={(e) => setSite({ ...site, about_intro: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Teaching Methodology</label>
                  <textarea rows={3} value={site.teaching_methodology} onChange={(e) => setSite({ ...site, teaching_methodology: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Vision</label>
                  <textarea rows={2} value={site.vision} onChange={(e) => setSite({ ...site, vision: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Mission</label>
                  <textarea rows={2} value={site.mission} onChange={(e) => setSite({ ...site, mission: e.target.value })} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
              </div>

              {/* Faculty & Achievements */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[#DDE1EA]">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#142B50]">Faculty Profiles ({Array.isArray(site.faculty) ? site.faculty.length : 0})</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSite({
                          ...site,
                          faculty: [
                            ...(Array.isArray(site.faculty) ? site.faculty : []),
                            { id: `fac-${Date.now()}`, name: '', designation: 'Senior Instructor', specialization: '', bio: '' },
                          ],
                        })
                      }
                      className="neu-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                    >
                      + Add Faculty
                    </button>
                  </div>
                  {site.faculty.map((f, idx) => (
                    <div key={f.id} className="neu-inset rounded-xl p-3 space-y-2 text-xs">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Name"
                          value={f.name}
                          onChange={(e) => {
                            const next = [...site.faculty];
                            next[idx] = { ...f, name: e.target.value };
                            setSite({ ...site, faculty: next });
                          }}
                          className="neu-input flex-1 px-2.5 py-1 rounded-lg text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setSite({ ...site, faculty: site.faculty.filter((_, i) => i !== idx) })}
                          className="text-red-700 px-1.5"
                          aria-label="Remove faculty"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="Designation & Specialization"
                        value={f.designation}
                        onChange={(e) => {
                          const next = [...site.faculty];
                          next[idx] = { ...f, designation: e.target.value };
                          setSite({ ...site, faculty: next });
                        }}
                        className="neu-input w-full px-2.5 py-1 rounded-lg text-xs"
                      />
                    </div>
                  ))}
                </div>

              </div>
            </form>
          )}

          {/* Staff Accounts */}
          <section className="neu-card-static rounded-3xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#142B50]" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-[#142B50]">Staff &amp; Role Management ({staff.length})</h2>
            </div>

            {isSuperAdmin && (
              <form onSubmit={handleAddStaff} className="neu-inset rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-[#252A32] mb-1">Full Name</label>
                  <input type="text" required value={staffName} onChange={(e) => setStaffName(e.target.value)} className="neu-input w-full px-3 py-1.5 rounded-xl text-xs" />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-[#252A32] mb-1">Email</label>
                  <input type="email" required value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} className="neu-input w-full px-3 py-1.5 rounded-xl text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#252A32] mb-1">Role</label>
                  <select value={staffRole} onChange={(e) => setStaffRole(e.target.value as typeof staffRole)} className="neu-input w-full px-2.5 py-1.5 rounded-xl text-xs">
                    <option value="admin">Admin</option>
                    <option value="instructor">Instructor</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#252A32] mb-1">Password</label>
                  <input type="password" required minLength={8} value={staffPassword} onChange={(e) => setStaffPassword(e.target.value)} className="neu-input w-full px-3 py-1.5 rounded-xl text-xs" />
                </div>
                <button type="submit" disabled={addingStaff} className="neu-btn-primary sm:col-span-2 px-3 py-2 rounded-xl text-xs font-semibold">
                  {addingStaff ? 'Adding...' : 'Add Staff'}
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DDE1EA] text-[#747B86]">
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Status</th>
                    {isSuperAdmin && <th className="py-2 text-right">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE1EA]">
                  {staff.map((st) => (
                    <tr key={st.id}>
                      <td className="py-2.5 pr-4 font-semibold text-[#142B50]">{st.name}</td>
                      <td className="py-2.5 pr-4 font-mono text-[#252A32]">{st.email}</td>
                      <td className="py-2.5 pr-4 font-mono uppercase text-[11px] text-[#747B86]">{st.role}</td>
                      <td className="py-2.5 pr-4 font-mono uppercase text-[11px]">
                        <span className={st.status === 'active' ? 'text-emerald-700 font-semibold' : 'text-red-700'}>
                          {st.status}
                        </span>
                      </td>
                      {isSuperAdmin && (
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiJson(`/api/admin/staff/${st.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: st.status === 'active' ? 'inactive' : 'active' }),
                              });
                              onNotify('Staff status updated.', 'ok');
                              await loadSiteAndStaff();
                            }}
                            className="neu-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                          >
                            {st.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: REPORTS & EXPORTS */}
      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-3 justify-end">
            <button
              type="button"
              onClick={() => downloadFromApi('/api/admin/reports/export?type=course_summary', 'BrightFuture_course_summary.xlsx')}
              className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              Export Course Summary (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => downloadFromApi('/api/admin/reports/export?type=note_payments', 'BrightFuture_note_payments.csv')}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              Export Note Payments (.csv)
            </button>
          </div>

          {!reports ? (
            <div className="h-48 rounded-3xl neu-card-static animate-pulse" />
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'Active Students', value: `${reports.studentsByStatus.active || 0} / ${reports.studentsByStatus.total || 0}` },
                  { label: 'Note Sales Revenue', value: `₹${(reports.noteSalesInr || 0).toLocaleString('en-IN')}` },
                  { label: 'Valid ID Cards', value: String(reports.idCardStats.valid_cards || 0) },
                  { label: 'Valid Certificates', value: String(reports.validCertificatesCount || 0) },
                ].map((k) => (
                  <div key={k.label} className="neu-card rounded-2xl p-5 space-y-1">
                    <p className="text-xs text-[#747B86]">{k.label}</p>
                    <p className="font-mono text-xl font-bold text-[#142B50] tabular-nums">{k.value}</p>
                  </div>
                ))}
              </div>

              <div className="neu-card-static rounded-2xl p-6 space-y-3">
                <h2 className="font-display text-base font-bold text-[#142B50]">Course-Wise Enrollment &amp; Completion</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#DDE1EA] text-[#747B86]">
                        <th className="py-2 pr-4">Course Title</th>
                        <th className="py-2 pr-4">Duration</th>
                        <th className="py-2 pr-4 text-right">Enrolled</th>
                        <th className="py-2 text-right">Completed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDE1EA]">
                      {reports.courseWiseEnrollment.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-4 font-semibold text-[#142B50]">{c.title}</td>
                          <td className="py-2.5 pr-4 text-[#747B86]">{c.estimated_duration || '—'}</td>
                          <td className="py-2.5 pr-4 font-mono text-right text-[#252A32]">{c.enrolled_count}</td>
                          <td className="py-2.5 font-mono text-right text-[#142B50] font-semibold">{c.completed_count || 0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal: Diploma / Additional Course */}
      {addlModal && (
        <ModalPortal>
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] liquid-glass-backdrop flex items-center justify-center p-4">
            <form onSubmit={handleSaveAddlCourse} className="liquid-glass-floating bx-modal-enter w-full max-w-lg rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DDE1EA] pb-3">
                <h3 className="font-display text-lg font-bold text-[#142B50]">
                  {addlModal.item ? 'Edit Diploma / Track' : 'Add Diploma / Career Program'}
                </h3>
                <button type="button" onClick={() => setAddlModal(null)} className="neu-btn-secondary p-1.5 rounded-xl"><X className="w-4 h-4" /></button>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Title *</label>
                <input type="text" required value={acTitle} onChange={(e) => setAcTitle(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Short Description</label>
                <textarea rows={2} value={acDesc} onChange={(e) => setAcDesc(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Duration</label>
                  <input type="text" value={acDur} onChange={(e) => setAcDur(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252A32] mb-1">Eligibility</label>
                  <input type="text" value={acElig} onChange={(e) => setAcElig(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Fee Info</label>
                <input type="text" value={acFee} onChange={(e) => setAcFee(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252A32] mb-1">Syllabus Highlights (one per line)</label>
                <textarea rows={3} value={acHighlights} onChange={(e) => setAcHighlights(e.target.value)} className="neu-input w-full px-3 py-2 rounded-xl text-xs" />
              </div>
              <label className="flex items-center gap-2 text-xs text-[#252A32]">
                <input type="checkbox" checked={acPublished} onChange={(e) => setAcPublished(e.target.checked)} className="accent-[#142B50]" />
                Published on Public Website
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddlModal(null)} className="neu-btn-secondary px-4 py-2 rounded-xl text-xs">Cancel</button>
                <button type="submit" disabled={savingAc} className="neu-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">
                  {savingAc ? 'Saving...' : 'Save Program'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
