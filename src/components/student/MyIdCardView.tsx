import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Phone,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { apiBlob, apiJson, formatDateShort } from '../../lib/api';
import type { IdCardOrientation, IdCardTemplateKey } from '../../shared/types';
import { InstituteLogo } from '../BalixaLogo';

interface StudentIdCardPayload {
  id: number;
  card_number: string;
  student_code: string;
  student_name: string;
  admission_number?: string | null;
  primary_course_title: string;
  batch_name?: string | null;
  issue_date: string;
  valid_until: string;
  emergency_contact?: string | null;
  template_key: IdCardTemplateKey;
  orientation: IdCardOrientation;
  status: string;
  display_status: 'Valid' | 'Expired' | 'Revoked';
  revoked_reason?: string | null;
  has_photo: boolean;
  photo_url: string | null;
  verify_path: string;
}

interface MyIdCardViewProps {
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export const MyIdCardView: React.FC<MyIdCardViewProps> = ({ onNotify }) => {
  const [card, setCard] = useState<StudentIdCardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [cardSide, setCardSide] = useState<'front' | 'back'>('front');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [photoObjectUrl, setPhotoObjectUrl] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const loadIdCard = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ card: StudentIdCardPayload | null }>('/api/student/id-card');
      setCard(res.card);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Digital Student ID Card.', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadIdCard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!card?.verify_path) {
      setQrDataUrl('');
      return;
    }
    const fullUrl = `${window.location.origin}${card.verify_path}`;
    QRCode.toDataURL(fullUrl, {
      width: 240,
      margin: 1,
      color: { dark: '#142B50', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [card?.verify_path]);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    if (!card?.photo_url) {
      setPhotoObjectUrl(null);
      return;
    }
    if (
      card.photo_url.startsWith('data:') ||
      card.photo_url.startsWith('http://') ||
      card.photo_url.startsWith('https://')
    ) {
      setPhotoObjectUrl(card.photo_url);
      return;
    }
    apiBlob(card.photo_url)
      .then(({ blob }) => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setPhotoObjectUrl(objUrl);
      })
      .catch(() => {
        if (active) setPhotoObjectUrl(null);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [card?.photo_url]);

  const handleDownloadPdf = async () => {
    if (!card) return;
    setDownloadingPdf(true);
    try {
      const { blob, filename } = await apiBlob('/api/student/id-card/pdf');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${card.student_code}_ID_Card.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify('CR80 Printable ID Card PDF downloaded.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to download ID Card PDF.', 'err');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleCopyVerifyLink = async () => {
    if (!card) return;
    const url = `${window.location.origin}${card.verify_path}`;
    try {
      await navigator.clipboard.writeText(url);
      onNotify('QR verification link copied to clipboard.', 'ok');
    } catch {
      onNotify(url, 'ok');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 bx-panel-enter">
        <div className="h-28 rounded-3xl neu-card-static animate-pulse" />
        <div className="h-80 rounded-3xl neu-card-static animate-pulse max-w-xl mx-auto" />
      </div>
    );
  }

  if (!card) {
    return (
      <div className="space-y-6 bx-panel-enter">
        <div className="neu-card-static rounded-3xl p-8 sm:p-12 text-center space-y-4 max-w-2xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-[#142B50]/10 text-[#142B50] flex items-center justify-center mx-auto">
            <CreditCard className="w-7 h-7" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#142B50]">Digital Student ID Card</h1>
          <p className="text-sm text-[#747B86] max-w-md mx-auto leading-relaxed">
            Your official Digital Student ID card has not been issued by Bright Future Computer Training Centre administration yet. Once generated, you can view, verify via QR, or download your printable CR80 PDF here.
          </p>
          <p className="text-xs font-mono text-[#142B50]">Institute Helpdesk: 9992369151</p>
        </div>
      </div>
    );
  }

  const verifyUrl = `${window.location.origin}${card.verify_path}`;
  const isVertical = card.orientation === 'vertical';
  const initials = card.student_name
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const cardSurfaceClass =
    card.template_key === 'royal_gold'
      ? 'bg-gradient-to-br from-[#142B50] via-[#102342] to-[#0B1930] text-white border-2 border-[#D6AD55]/70'
      : card.template_key === 'white_navy'
        ? 'bg-white text-[#252A32] border-2 border-[#142B50]'
        : 'bg-gradient-to-br from-[#FFFFFF] to-[#F6F5F1] text-[#252A32] border border-[#DDE1EA]';

  const mutedTextClass =
    card.template_key === 'royal_gold' ? 'text-white/75' : 'text-[#747B86]';

  const strongTextClass =
    card.template_key === 'royal_gold' ? 'text-white' : 'text-[#142B50]';

  return (
    <div className="space-y-6 bx-panel-enter">
      {/* Header Controls */}
      <div className="neu-card-static rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <p className="text-[11px] font-mono tracking-[0.18em] text-[#747B86] uppercase">
            OFFICIAL DIGITAL IDENTITY · CR80 STANDARD
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#142B50] mt-0.5">
            My Student ID Card
          </h1>
          <p className="text-xs sm:text-sm text-[#747B86] mt-1">
            Card {card.card_number} · {card.orientation === 'vertical' ? 'Vertical' : 'Horizontal'} Layout · QR Verification Ready
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCardSide((s) => (s === 'front' ? 'back' : 'front'))}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Show {cardSide === 'front' ? 'Back (QR)' : 'Front Side'}
          </button>

          <button
            type="button"
            onClick={handleCopyVerifyLink}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            Copy Verify URL
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            Print
          </button>

          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
            className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {downloadingPdf ? 'Generating PDF...' : 'Download CR80 PDF'}
          </button>
        </div>
      </div>

      {/* Status Alert Banner */}
      {card.display_status !== 'Valid' && (
        <div
          role="alert"
          className={`rounded-2xl p-4 flex items-start gap-3 text-xs border no-print ${
            card.display_status === 'Revoked'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              Card Status: {card.display_status}
            </p>
            <p className="mt-0.5">
              {card.revoked_reason || 'Please contact Bright Future Computer Training Centre administration (9992369151) for renewal or assistance.'}
            </p>
          </div>
        </div>
      )}

      {/* Interactive Card Canvas + Verification Details Bento */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Card Preview Container */}
        <div className="lg:col-span-7 neu-card-static rounded-3xl p-6 sm:p-8 flex flex-col items-center justify-center gap-5">
          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => setCardSide('front')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                cardSide === 'front' ? 'neu-btn-primary' : 'neu-btn-secondary'
              }`}
            >
              Front View
            </button>
            <button
              type="button"
              onClick={() => setCardSide('back')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                cardSide === 'back' ? 'neu-btn-primary' : 'neu-btn-secondary'
              }`}
            >
              Back View (QR Verification)
            </button>
          </div>

          <div
            className={`w-full ${
              isVertical ? 'max-w-[330px] min-h-[500px]' : 'max-w-[500px] min-h-[310px]'
            } rounded-3xl shadow-2xl overflow-hidden flex flex-col justify-between transition-all ${cardSurfaceClass}`}
          >
            {cardSide === 'front' ? (
              <>
                {/* Front Header Band */}
                <div
                  className={`px-5 py-3.5 flex items-center justify-between gap-3 ${
                    card.template_key === 'white_navy'
                      ? 'bg-[#142B50] text-white border-b-2 border-[#D6AD55]'
                      : card.template_key === 'royal_gold'
                        ? 'border-b border-[#D6AD55]/35 bg-[#0B1930]/60'
                        : 'border-b border-[#DDE1EA] bg-[#F6F5F1]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <InstituteLogo size={34} />
                    <div className="min-w-0">
                      <p className="font-display text-xs sm:text-sm font-bold leading-tight truncate">
                        BRIGHT FUTURE
                      </p>
                      <p
                        className={`text-[10px] tracking-[0.12em] uppercase truncate ${
                          card.template_key === 'minimal_premium' ? 'text-[#747B86]' : 'text-[#D6AD55]'
                        }`}
                      >
                        Computer Training Centre
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase shrink-0 ${
                      card.display_status === 'Valid'
                        ? 'bg-[#D6AD55] text-[#0B1930]'
                        : 'bg-red-600 text-white'
                    }`}
                  >
                    {card.display_status}
                  </span>
                </div>

                {/* Front Body */}
                <div
                  className={`p-5 flex-1 flex ${
                    isVertical ? 'flex-col items-center text-center gap-4' : 'items-center gap-5'
                  }`}
                >
                  <div
                    className={`${
                      isVertical ? 'w-28 h-32' : 'w-24 h-28'
                    } rounded-2xl overflow-hidden shrink-0 border-2 ${
                      card.template_key === 'royal_gold' ? 'border-[#D6AD55]/70 bg-[#1A3664]' : 'border-[#142B50]/25 bg-[#F1F2F6]'
                    } flex items-center justify-center`}
                  >
                    {photoObjectUrl ? (
                      <img
                        src={photoObjectUrl}
                        alt={card.student_name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-1">
                        <User className={`w-7 h-7 ${mutedTextClass}`} aria-hidden="true" />
                        <span className={`font-display text-sm font-bold ${strongTextClass}`}>{initials}</span>
                      </div>
                    )}
                  </div>

                  <div className={`min-w-0 flex-1 space-y-2 ${isVertical ? 'w-full' : ''}`}>
                    <div>
                      <p className={`text-[10px] font-mono uppercase tracking-[0.16em] ${mutedTextClass}`}>
                        STUDENT IDENTITY CARD
                      </p>
                      <h2 className={`font-display text-lg sm:text-xl font-bold truncate ${strongTextClass}`}>
                        {card.student_name}
                      </h2>
                    </div>

                    <div className={`grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs ${isVertical ? 'text-left bg-black/5 p-3 rounded-xl' : ''}`}>
                      <div>
                        <p className={`text-[10px] ${mutedTextClass}`}>Student ID</p>
                        <p className={`font-mono font-bold tabular-nums ${strongTextClass}`}>{card.student_code}</p>
                      </div>
                      <div>
                        <p className={`text-[10px] ${mutedTextClass}`}>Admission No.</p>
                        <p className={`font-mono font-semibold tabular-nums ${strongTextClass}`}>
                          {card.admission_number || 'Verified'}
                        </p>
                      </div>
                      <div className="col-span-2">
                        <p className={`text-[10px] ${mutedTextClass}`}>Enrolled Course</p>
                        <p className={`font-semibold truncate ${strongTextClass}`}>
                          {card.primary_course_title || 'Computer Training Program'}
                        </p>
                      </div>
                      {card.batch_name && (
                        <div className="col-span-2">
                          <p className={`text-[10px] ${mutedTextClass}`}>Batch</p>
                          <p className={`font-medium truncate ${strongTextClass}`}>{card.batch_name}</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Front Footer */}
                <div
                  className={`px-5 py-3 flex items-center justify-between text-[10px] font-mono border-t ${
                    card.template_key === 'royal_gold'
                      ? 'border-[#D6AD55]/30 bg-[#0B1930]/50 text-white/80'
                      : 'border-[#DDE1EA] bg-[#F6F5F1] text-[#747B86]'
                  }`}
                >
                  <span>Issued: {formatDateShort(card.issue_date)}</span>
                  <span className="font-semibold">Valid Until: {formatDateShort(card.valid_until)}</span>
                </div>
              </>
            ) : (
              /* Back Side (QR Verification) */
              <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-4">
                <div className="flex items-center justify-between border-b border-current/15 pb-3">
                  <div>
                    <p className={`text-[10px] font-mono uppercase tracking-[0.16em] ${mutedTextClass}`}>
                      INSTANT QR VERIFICATION
                    </p>
                    <p className={`font-display text-sm font-bold ${strongTextClass}`}>
                      Bright Future Computer Training Centre
                    </p>
                  </div>
                  <QrCode className={`w-5 h-5 ${card.template_key === 'royal_gold' ? 'text-[#D6AD55]' : 'text-[#142B50]'}`} aria-hidden="true" />
                </div>

                <div className={`flex ${isVertical ? 'flex-col' : 'flex-row'} items-center gap-4 flex-1 justify-center`}>
                  <div className="p-2.5 rounded-2xl bg-white border border-[#DDE1EA] shadow-sm shrink-0">
                    {qrDataUrl ? (
                      <img src={qrDataUrl} alt={`Verification QR for ${card.student_code}`} className="w-28 h-28" />
                    ) : (
                      <div className="w-28 h-28 flex items-center justify-center text-xs text-[#747B86]">QR Ready</div>
                    )}
                  </div>
                  <div className={`space-y-1.5 text-xs ${isVertical ? 'text-center' : 'text-left'}`}>
                    <p className={`font-semibold ${strongTextClass}`}>Scan to Verify Authenticity</p>
                    <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
                      Scanning opens the official verification page displaying non-sensitive student enrollment status.
                    </p>
                    <p className={`font-mono text-[10px] ${mutedTextClass}`}>Card #: {card.card_number}</p>
                    <p className={`font-mono text-[10px] ${mutedTextClass}`}>
                      Emergency / Helpline: {card.emergency_contact || '9992369151'}
                    </p>
                  </div>
                </div>

                <div className={`text-[10px] leading-relaxed border-t border-current/15 pt-3 ${mutedTextClass}`}>
                  This Digital ID Card remains the property of Bright Future Computer Training Centre. If found, please call{' '}
                  <span className="font-mono font-semibold">9992369151</span>.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Side Metadata & QR Verification Explainer */}
        <div className="lg:col-span-5 space-y-4 no-print">
          <div className="neu-card-static rounded-3xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              {card.display_status === 'Valid' ? (
                <ShieldCheck className="w-5 h-5 text-emerald-600" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-600" aria-hidden="true" />
              )}
              <h3 className="font-display text-base font-bold text-[#142B50]">
                Verification Status: {card.display_status}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#747B86]">Card Number</p>
                <p className="font-mono font-semibold text-[#142B50] mt-0.5">{card.card_number}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#747B86]">Template</p>
                <p className="font-semibold text-[#142B50] mt-0.5 capitalize">{card.template_key.replace('_', ' ')}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#747B86]">Issue Date</p>
                <p className="font-mono font-semibold text-[#142B50] mt-0.5">{formatDateShort(card.issue_date)}</p>
              </div>
              <div className="neu-inset rounded-xl p-3">
                <p className="text-[#747B86]">Valid Until</p>
                <p className="font-mono font-semibold text-[#142B50] mt-0.5">{formatDateShort(card.valid_until)}</p>
              </div>
            </div>

            <div className="neu-inset rounded-2xl p-4 space-y-2 text-xs">
              <p className="font-semibold text-[#142B50]">Public QR Verification Endpoint</p>
              <p className="font-mono text-[11px] text-[#252A32] break-all select-all">{verifyUrl}</p>
              <p className="text-[#747B86] leading-relaxed">
                For your privacy, scanning this QR exposes only your institute name, full name, Student ID, primary course, dates, and Valid/Expired/Revoked status—never your phone, email, or home address.
              </p>
              <div className="pt-1 flex flex-wrap gap-2">
                <a
                  href={card.verify_path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="neu-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Open Public Verify Page
                </a>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-[#747B86] pt-1">
              <Phone className="w-3.5 h-3.5 text-[#142B50]" aria-hidden="true" />
              <span>Need photo or batch corrections? Call Helpdesk: </span>
              <a href="tel:9992369151" className="font-mono font-semibold text-[#142B50] hover:underline">
                9992369151
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
