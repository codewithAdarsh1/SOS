// screens/AddFamily.jsx — QR show/scan/type-code + live ?invite= support
import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode, Camera, ArrowLeft, Copy, Key } from '@phosphor-icons/react';
import api from '../api.js';
import { PrimaryButton, SecondaryButton } from '../components/index.jsx';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppState } from '../store.js';
import QRCode from 'qrcode';

export default function AddFamily() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { state, dispatch, toast } = useAppState();

  const [mode, setMode] = useState(null); // 'show' | 'scan' | 'type'
  const [invite, setInvite] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState(null);
  const [status, setStatus] = useState(null); // 'pending' | 'accepted'
  const [error, setError] = useState(null);
  const [timeLeft, setTimeLeft] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);

  const mapInviteError = (e) => {
    if (e.code === 'invite.expired') return t('family.invite.expired');
    if (e.code === 'invite.exhausted') return t('family.invite.used');
    if (e.code === 'invite.self') return t('family.invite.own');
    if (e.code === 'invite.already_member') return t('family.invite.already_member');
    return e.message || t('family.invite.wrong_code');
  };

  // Auto-load ?invite=TOKEN if arrived via /i/:token
  useEffect(() => {
    const token = searchParams.get('invite');
    if (!token) return;
    api.previewInvite(token)
      .then(data => setPreview({ ...data, token }))
      .catch(e => setError(mapInviteError(e)));
  }, [searchParams]);

  // Transition automatically from pending -> accepted on SSE join_accepted
  useEffect(() => {
    if (status === 'pending' && state.joinAccepted) {
      setStatus('accepted');
      dispatch({ type: 'SET_JOIN_ACCEPTED', payload: null });
    }
  }, [state.joinAccepted, status]);

  const showCode = async () => {
    setError(null);
    setMode('show');
    clearInterval(timerRef.current);
    try {
      const data = await api.createInvite();
      setInvite(data);
      const qrTarget = data.link ?? data.url ?? `${window.location.origin}/i/${data.token}`;
      const secs = Math.max(10, Math.round((new Date(data.expiresAt) - Date.now()) / 1000));
      setTimeLeft(secs);
      const url = await QRCode.toDataURL(qrTarget, {
        errorCorrectionLevel: 'Q',
        margin: 3,
        width: 260,
        color: { dark: '#000000', light: '#fdfcfc' },
      });
      setQrDataUrl(url);
      timerRef.current = setInterval(() => {
        setTimeLeft(cur => {
          if (cur <= 1) {
            clearInterval(timerRef.current);
            showCode();
            return 0;
          }
          return cur - 1;
        });
      }, 1000);
    } catch (e) {
      setError(mapInviteError(e));
    }
  };

  useEffect(() => () => {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach(tr => tr.stop());
  }, []);

  const startScan = async () => {
    setError(null);
    setMode('scan');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      if ('BarcodeDetector' in window) {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const scan = async () => {
          try {
            const results = await detector.detect(videoRef.current);
            if (results.length > 0) {
              stream.getTracks().forEach(tr => tr.stop());
              await handleScannedValue(results[0].rawValue);
              return;
            }
          } catch {}
          if (streamRef.current?.active) requestAnimationFrame(scan);
        };
        requestAnimationFrame(scan);
      }
    } catch {
      setMode('type');
    }
  };

  const handleScannedValue = async (url) => {
    const match = url.match(/(?:\/i\/|invite=)([A-Za-z0-9_-]+)/);
    if (!match) { setError(t('family.invite.wrong_code')); return; }
    try {
      const data = await api.previewInvite(match[1]);
      setPreview({ ...data, token: match[1] });
    } catch (e) {
      setError(mapInviteError(e));
    }
  };

  const handleTypeCode = async () => {
    if (code.length !== 6) return;
    setError(null);
    try {
      const data = await api.redeemByCode(code);
      setStatus(data.status === 'already_member' ? 'accepted' : 'pending');
      setPreview({ creatorName: data.creatorName || 'Circle host', circleName: data.circleName || 'Family' });
    } catch (e) {
      setError(mapInviteError(e));
    }
  };

  const handleAccept = async () => {
    setError(null);
    try {
      await api.redeemInvite(preview.token);
      setStatus('pending');
    } catch (e) {
      setError(mapInviteError(e));
    }
  };

  const copyLink = async () => {
    const link = invite?.link || '';
    if (!link) return;
    await navigator.clipboard?.writeText(link).catch(() => {});
    toast(t('family.invite.copied'));
  };

  if (status === 'accepted') {
    return (
      <div className="screen screen-narrow" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', minHeight: '60vh' }}>
        <div className="card" style={{ width: '100%', maxWidth: 420 }}>
          <h2 style={{ color: 'var(--safe)', marginBottom: 16 }}>✓ {t('family.add.accepted')}</h2>
          <PrimaryButton onClick={() => navigate('/family')}>{t('common.done')}</PrimaryButton>
        </div>
      </div>
    );
  }

  if (status === 'pending') {
    return (
      <div className="screen screen-narrow" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', minHeight: '60vh' }}>
        <div className="card" style={{ width: '100%', maxWidth: 420 }}>
          <span className="spinner" style={{ width: 38, height: 38, marginBottom: 16 }} />
          <p style={{ marginBottom: 20 }}>{t('family.add.waiting', { name: preview?.creatorName ?? '…' })}</p>
          <SecondaryButton onClick={() => navigate('/family')}>{t('common.back')}</SecondaryButton>
        </div>
      </div>
    );
  }

  if (preview) {
    return (
      <div className="screen screen-narrow" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', minHeight: '60vh' }}>
        <div className="card" style={{ width: '100%', maxWidth: 420 }}>
          <div style={{ width: 64, height: 64, borderRadius: 9999, background: 'var(--color-ink)', color: 'var(--color-eggshell)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 500, margin: '0 auto 16px' }}>
            {(preview.creatorName ?? 'F').slice(0, 1).toUpperCase()}
          </div>
          <h2 style={{ marginBottom: 6 }}>{t('family.add.preview.title', { name: preview.creatorName })}</h2>
          <p>{t('family.add.preview.circle', { circle: preview.circleName })}</p>
          {preview.secondsLeft && (
            <p className="mono" style={{ marginTop: 8, fontSize: 12 }}>{t('family.add.preview.expires', { n: preview.secondsLeft })}</p>
          )}
          <div style={{ display: 'flex', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
            <PrimaryButton style={{ flex: '1 1 130px' }} onClick={handleAccept}>{t('family.add.yes')}</PrimaryButton>
            <SecondaryButton style={{ flex: '1 1 130px' }} onClick={() => { setPreview(null); setMode(null); }}>{t('family.add.no')}</SecondaryButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen screen-narrow">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
        <button className="icon-pill-btn" onClick={() => navigate('/family')} aria-label={t('common.back')}>
          <ArrowLeft size={18} />
        </button>
        <h1>{t('family.add')}</h1>
      </div>

      {!mode && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <PrimaryButton onClick={showCode}><QrCode size={20} /> {t('family.add.showcode')}</PrimaryButton>
          <SecondaryButton onClick={startScan}><Camera size={20} /> {t('family.add.scan')}</SecondaryButton>
          <SecondaryButton onClick={() => setMode('type')}><Key size={20} /> {t('family.add.typecode')}</SecondaryButton>
        </div>
      )}

      {mode === 'show' && !invite && (
        <div className="qr-card" style={{ margin: '0 auto', minHeight: 300, justifyContent: 'center' }}>
          <span className="spinner" style={{ width: 32, height: 32 }} />
          <p className="mono">{t('common.loading')}</p>
        </div>
      )}

      {mode === 'show' && invite && (
        <div className="qr-card" style={{ margin: '0 auto' }}>
          {qrDataUrl && <img src={qrDataUrl} alt="Family QR Code" className="qr-img" />}
          <div className="qr-code">{invite.code}</div>
          <span className="mono" style={{ color: 'var(--color-smoke)' }}>
            {t('family.add.preview.expires', { n: timeLeft ?? 600 })}
          </span>
          <div style={{ display: 'flex', gap: 8, width: '100%', flexWrap: 'wrap' }}>
            <SecondaryButton style={{ flex: '1 1 130px' }} onClick={copyLink}>
              <Copy size={16} />
              {t('family.invite.copy')}
            </SecondaryButton>
            <SecondaryButton style={{ flex: '1 1 120px' }} onClick={() => { clearInterval(timerRef.current); setMode(null); setInvite(null); setQrDataUrl(null); }}>
              {t('common.cancel')}
            </SecondaryButton>
          </div>
        </div>
      )}

      {mode === 'scan' && (
        <div className="card" style={{ textAlign: 'center' }}>
          <video ref={videoRef} autoPlay playsInline style={{ width: '100%', borderRadius: 16, background: '#000', maxHeight: 340, objectFit: 'cover' }} />
          <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
            <SecondaryButton style={{ flex: '1 1 130px' }} onClick={() => setMode('type')}>{t('family.add.typecode')}</SecondaryButton>
            <SecondaryButton style={{ flex: '1 1 120px' }} onClick={() => { streamRef.current?.getTracks().forEach(tr => tr.stop()); setMode(null); }}>{t('common.cancel')}</SecondaryButton>
          </div>
        </div>
      )}

      {mode === 'type' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 style={{ textAlign: 'center' }}>{t('family.add.typecode')}</h3>
          <input
            className="input mono"
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder={t('family.add.code_placeholder')}
            value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ textAlign: 'center', letterSpacing: 'clamp(0.14em, 3vw, 0.3em)', fontSize: 'clamp(1.4rem, 6vw, 2rem)', minHeight: 64 }}
            autoFocus
          />
          <PrimaryButton onClick={handleTypeCode} disabled={code.length !== 6}>{t('common.send')}</PrimaryButton>
          <SecondaryButton onClick={() => setMode(null)}>{t('common.cancel')}</SecondaryButton>
        </div>
      )}

      {error && (
        <div className="card tier-emergency" style={{ marginTop: 14, textAlign: 'center' }}>
          {error}
        </div>
      )}
    </div>
  );
}
