'use client';

import { useEffect, useState, type SyntheticEvent } from 'react';
import Image from 'next/image';
import type {
  ChatMessage,
  ImageAttachment,
  ProofPhoto,
  ServiceProof,
} from '@/lib/lifeMarket';
import { maskContactDetails } from '@/lib/lifeMarket';
import { useLanguage } from './language-provider';
import { BrandText } from './brand-wordmark';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';

export const PROOF_BUCKET = 'booking-proofs';

export function isProofPhoto(src: string | null | undefined): src is string {
  return Boolean(src && src.trim().length > 0);
}

/**
 * Resolve a stored proof to a renderable image URL.
 * Prefers an inline dataUrl, then a full URL, then a signed URL for a bucket path.
 * Returns null when nothing usable is stored.
 */
export async function resolveProofSrc(
  photo: ProofPhoto | undefined | null,
): Promise<string | null> {
  if (!photo) return null;
  if (isProofPhoto(photo.dataUrl)) return photo.dataUrl;
  if (isProofPhoto(photo.url)) return photo.url;
  const path = photo.path?.trim();
  if (!path || !isSupabaseConfigured) return null;
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export function readProofSrcSync(
  photo: ProofPhoto | undefined | null,
): string | null {
  if (!photo) return null;
  if (isProofPhoto(photo.dataUrl)) return photo.dataUrl;
  if (isProofPhoto(photo.url)) return photo.url;
  return null;
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function readImageFile(file: File): Promise<ImageAttachment> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Choose an image file.'));
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return Promise.reject(new Error('Images must be 5 MB or smaller.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read this image. Please try another file.'));
        return;
      }
      resolve({
        id: `image-${globalThis.crypto?.randomUUID?.() ??
          `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`,
        dataUrl: reader.result,
        fileName: file.name,
        mimeType: file.type,
      });
    };
    reader.onerror = () => reject(new Error('Could not read this image. Please try another file.'));
    reader.readAsDataURL(file);
  });
}

interface ImagePickerProps {
  value: ImageAttachment[];
  onChange: (images: ImageAttachment[]) => void;
  onPreview: (src: string) => void;
  compact?: boolean;
}

export function ImagePicker({ value, onChange, onPreview, compact = false }: ImagePickerProps) {
  const { t, known } = useLanguage();
  const [error, setError] = useState('');

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setError('');
    try {
      const loaded = await Promise.all(Array.from(files).map(readImageFile));
      onChange([...value, ...loaded]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load the selected image.');
    }
  }

  return (
    <div className="mt-2">
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-sky-200 bg-white px-3 py-2 text-xs font-semibold text-sky-800">
        <span aria-hidden="true">📎</span>
        {t('Attach image')}
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={(event) => {
            void handleFiles(event.target.files);
            event.currentTarget.value = '';
          }}
          className="sr-only"
        />
      </label>
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {value.map((image, index) => (
            <div key={`${image.id || 'image'}-${index}`} className="relative">
              <button type="button" onClick={() => onPreview(image.dataUrl)} aria-label={t('Preview {name}', { name: image.fileName })}>
                <Image src={image.dataUrl} alt={image.fileName} width={96} height={96} unoptimized className={`${compact ? 'h-12 w-12' : 'h-16 w-16'} rounded-lg border object-cover`} />
              </button>
              <button
                type="button"
                onClick={() => onChange(value.filter((_, itemIndex) => itemIndex !== index))}
                aria-label={t('Remove {name}', { name: image.fileName })}
                className="absolute -right-1 -top-1 rounded-full bg-slate-900 px-1.5 text-xs font-bold text-white"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{known(error)}</p>}
    </div>
  );
}

interface MessageComposerProps {
  onSend: (text: string, attachments: ImageAttachment[]) => void;
  onPreview: (src: string) => void;
  placeholder: string;
  sendLabel: string;
  compact?: boolean;
}

export function MessageComposer({
  onSend,
  onPreview,
  placeholder,
  sendLabel,
  compact = false,
}: MessageComposerProps) {
  const { known } = useLanguage();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [contactWarning, setContactWarning] = useState('');

  function updateText(value: string) {
    const result = maskContactDetails(value);
    setText(result.value);
    setContactWarning(result.wasFiltered
      ? 'For your payment protection and Los Angeles service coverage, keep all communication and payments inside LifeCrew. Contact details and payment handles were masked.'
      : '');
  }

  function send() {
    const message = text.trim();
    if (!message && attachments.length === 0) return;
    onSend(message, attachments);
    setText('');
    setAttachments([]);
    setContactWarning('');
  }

  return (
    <div className="mt-2">
      <textarea
        value={text}
        onChange={(event) => updateText(event.target.value)}
        rows={compact ? 2 : 3}
        placeholder={known(placeholder)}
        className="w-full rounded-lg border border-sky-200 bg-white px-3 py-2 text-xs"
      />
      {contactWarning && <p role="alert" className="mt-1 text-[11px] font-semibold text-amber-700"><BrandText text={known(contactWarning)} /></p>}
      <ImagePicker value={attachments} onChange={setAttachments} onPreview={onPreview} compact={compact} />
      <button
        type="button"
        onClick={send}
        disabled={!text.trim() && attachments.length === 0}
        className="mt-2 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
      >
        {known(sendLabel)}
      </button>
    </div>
  );
}

export function MessageBubbles({
  messages,
  onPreview,
  currentSender,
}: {
  messages: ChatMessage[];
  onPreview: (src: string) => void;
  currentSender?: ChatMessage['sender'];
}) {
  const { t } = useLanguage();
  return (
    <div className="space-y-2">
      {messages.map((message, index) => {
        const safeText = maskContactDetails(message.text);
        const showGuardNotice = Boolean(message.hasMaskedContact || safeText.wasFiltered);
        return (
          <div key={`${message.id || 'message'}-${index}`} className={`rounded-xl p-2.5 ${message.sender === currentSender ? 'ml-4 bg-white' : 'mr-4 bg-sky-100'}`}>
            <p className="text-[10px] font-bold text-slate-500">{t(message.sender === 'pro' ? 'Pro' : 'Customer')}</p>
            {safeText.value && <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-800"><BrandText text={safeText.value} /></p>}
            {showGuardNotice && (
              <p className="mt-1 text-[10px] leading-relaxed text-amber-800">
                <BrandText text={t('For your payment protection and Los Angeles service coverage, keep all communication and payments inside LifeCrew.')} />
              </p>
            )}
            {message.attachments.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {message.attachments.map((image, index) => (
                  <button key={`${image.id || 'attachment'}-${index}`} type="button" onClick={() => onPreview(image.dataUrl)} aria-label={t('View {name}', { name: image.fileName })}>
                    <Image src={image.dataUrl} alt={image.fileName} width={160} height={160} unoptimized className="h-20 w-20 rounded-lg border object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function BeforeAfterProofGallery({
  proof,
  onChange,
  onPreview,
  locked = false,
}: {
  proof: ServiceProof;
  onChange: (
    proof: ServiceProof,
  ) => Promise<{ ok: boolean; error?: string }>;
  onPreview: (src: string) => void;
  locked?: boolean;
}) {
  const { t, known } = useLanguage();
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const [resolvedSrc, setResolvedSrc] = useState<Record<string, string | null>>({});
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  const [retryToken, setRetryToken] = useState(0);
  const proofKey = `${proof.before?.dataUrl ?? ""}|${proof.before?.path ?? ""}|${proof.before?.url ?? ""}::${proof.after?.dataUrl ?? ""}|${proof.after?.path ?? ""}|${proof.after?.url ?? ""}`;
  useEffect(() => {
    let active = true;
    void (async () => {
      const next: Record<string, string | null> = {};
      await Promise.all(
        (['before', 'after'] as const).map(async (phase) => {
          const src = await resolveProofSrc(proof[phase]);
          if (active) next[phase] = src;
        }),
      );
      if (active) setResolvedSrc(next);
    })();
    return () => {
      active = false;
    };
    // Resolve whenever the stored proof (by content key) or retry token changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proofKey, retryToken]);
  async function choosePhoto(phase: 'before' | 'after', file: File | undefined) {
    if (!file) return;
    try {
      const image = await readImageFile(file);
      const previous = proof[phase];
      const photo: ProofPhoto = {
        dataUrl: image.dataUrl,
        caption: previous?.caption ?? (phase === 'before' ? 'Pre-work condition' : 'Completed & tested'),
        updatedAt: new Date().toISOString(),
      };
      setSaveErrors((current) => {
        const next = { ...current };
        delete next[phase];
        return next;
      });
      const result = await onChange({ ...proof, [phase]: photo });
      if (!result.ok) {
        setSaveErrors((current) => ({ ...current, [phase]: result.error ?? 'Could not save photo.' }));
      }
    } catch (reason) {
      setSaveErrors((current) => ({
        ...current,
        [phase]: reason instanceof Error ? reason.message : 'Could not load the selected image.',
      }));
    }
  }

  function updateCaption(phase: 'before' | 'after', caption: string) {
    const photo = proof[phase];
    if (photo) onChange({ ...proof, [phase]: { ...photo, caption } });
  }

  function markImageError(
    phase: 'before' | 'after',
    event?: SyntheticEvent<HTMLImageElement>,
  ) {
    const currentSrc = event?.currentTarget?.src ?? '(unknown)';
    setImageErrors((current) => ({ ...current, [phase]: true }));
    if (typeof console !== 'undefined') {
      console.warn(`[proof] image failed to load for ${phase}; currentSrc=${currentSrc}. Check the signed URL / storage object.`, { currentSrc });
    }
  }

  function retryImage(phase: 'before' | 'after') {
    setImageErrors((current) => ({ ...current, [phase]: false }));
    setRetryToken((token) => token + 1);
  }

  return (
    <section className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
      <h3 className="text-xs font-bold text-slate-900">{t('Before & After Proof')}</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {(['before', 'after'] as const).map((phase) => {
          const photo = proof[phase];
          const label = phase === 'before' ? 'Before Service' : 'After Service';
          return (
            <div
              key={phase}
              className="relative h-36 overflow-hidden rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2"
            >
              <p className="text-[11px] font-bold text-slate-700">{t(label)}</p>
              {photo ? (
                <>
                  <button type="button" onClick={() => onPreview(resolvedSrc[phase] ?? photo.dataUrl ?? photo.url ?? "")} className="block w-full">
                    {resolvedSrc[phase] ? (
                      <img
                        src={resolvedSrc[phase]}
                        alt="Before service proof"
                        className="h-full w-full object-cover rounded-lg"
                        onError={(event) => markImageError(phase, event)}
                      />
                    ) : isProofPhoto(photo.dataUrl) || isProofPhoto(photo.url) ? (
                      <img
                        src={photo.dataUrl || photo.url}
                        alt="Before service proof"
                        className="h-full w-full object-cover rounded-lg"
                        onError={(event) => markImageError(phase, event)}
                      />
                    ) : isProofPhoto(photo.path) ? (
                      <span className="flex h-24 w-full items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-[11px] text-slate-500">
                        {known('Loading proof…')}
                      </span>
                    ) : null}
                  </button>
                  {imageErrors[phase] && (
                    <div className="mt-1 flex items-center gap-2 text-[11px] font-semibold text-amber-700">
                      <span>{known('Preview unavailable.')}</span>
                      <button type="button" onClick={() => retryImage(phase)} className="underline underline-offset-2">
                        {known('Retry')}
                      </button>
                    </div>
                  )}
                  {!locked && (
                    <>
                      <input value={known(photo.caption)} onChange={(event) => updateCaption(phase, event.target.value)} maxLength={100} placeholder={t('Add a short caption')} className="mt-2 w-full rounded-lg border px-2 py-1.5 text-xs" />
                      <button type="button" onClick={() => onChange({ ...proof, [phase]: undefined })} className="mt-1 text-[11px] font-semibold text-red-700">{t('Remove photo')}</button>
                    </>
                  )}
                  {locked && (
                    <p className="mt-1 text-[10px] font-semibold text-slate-500">
                      {known('Proof locked after completion.')}
                    </p>
                  )}
                </>
              ) : (
                !locked && (
                  <label className="flex h-24 cursor-pointer items-center justify-center rounded-lg border border-dashed bg-white text-center text-xs font-semibold text-slate-500">
                    {t(phase === 'before' ? 'Upload before photo' : 'Upload after photo')}
                    <input type="file" accept="image/*" onChange={(event) => { void choosePhoto(phase, event.target.files?.[0]); event.currentTarget.value = ''; }} className="sr-only" />
                  </label>
                )
              )}
              {saveErrors[phase] && (
                <p role="alert" className="mt-1 text-[10px] font-semibold text-red-700">
                  {known(saveErrors[phase])}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ImageLightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
  const { t } = useLanguage();
  if (!src) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/90 p-4" role="dialog" aria-modal="true" aria-label={t('Image preview')} onClick={onClose}>
      <button type="button" onClick={onClose} aria-label={t('Close image preview')} className="absolute right-4 top-4 rounded-full bg-white px-3 py-1 text-xl font-bold text-slate-900">×</button>
      <Image src={src} alt={t('Full-size preview')} width={1600} height={1200} unoptimized onClick={(event) => event.stopPropagation()} className="max-h-[90vh] max-w-full rounded-xl object-contain" />
    </div>
  );
}

