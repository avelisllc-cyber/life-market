'use client';

import { useState } from 'react';
import Image from 'next/image';
import type {
  ChatMessage,
  ImageAttachment,
  ProofPhoto,
  ServiceProof,
} from '@/lib/lifeMarket';
import { maskContactDetails } from '@/lib/lifeMarket';
import { useLanguage } from './language-provider';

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
      ? 'For your payment protection and California service coverage, keep all communication and payments inside Life Market. Contact details and payment handles were masked.'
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
      {contactWarning && <p role="alert" className="mt-1 text-[11px] font-semibold text-amber-700">{known(contactWarning)}</p>}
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
            {safeText.value && <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-800">{safeText.value}</p>}
            {showGuardNotice && (
              <p className="mt-1 text-[10px] leading-relaxed text-amber-800">
                {t('For your payment protection and California service coverage, keep all communication and payments inside Life Market.')}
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
}: {
  proof: ServiceProof;
  onChange: (proof: ServiceProof) => void;
  onPreview: (src: string) => void;
}) {
  const { t, known } = useLanguage();
  const [error, setError] = useState('');

  async function choosePhoto(phase: 'before' | 'after', file: File | undefined) {
    if (!file) return;
    setError('');
    try {
      const image = await readImageFile(file);
      const previous = proof[phase];
      const photo: ProofPhoto = {
        dataUrl: image.dataUrl,
        caption: previous?.caption ?? (phase === 'before' ? 'Pre-work condition' : 'Completed & tested'),
        updatedAt: new Date().toISOString(),
      };
      onChange({ ...proof, [phase]: photo });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load the selected image.');
    }
  }

  function updateCaption(phase: 'before' | 'after', caption: string) {
    const photo = proof[phase];
    if (photo) onChange({ ...proof, [phase]: { ...photo, caption } });
  }

  return (
    <section className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
      <h3 className="text-xs font-bold text-slate-900">{t('Before & After Proof')}</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {(['before', 'after'] as const).map((phase) => {
          const photo = proof[phase];
          const label = phase === 'before' ? 'Before Service' : 'After Service';
          return (
            <div key={phase} className="rounded-lg bg-slate-50 p-2">
              <p className="text-[11px] font-bold text-slate-700">{t(label)}</p>
              {photo ? (
                <>
                  <button type="button" onClick={() => onPreview(photo.dataUrl)} className="mt-2 block w-full">
                    <Image src={photo.dataUrl} alt={known(photo.caption || label)} width={640} height={400} unoptimized className="h-32 w-full rounded-lg object-cover" />
                  </button>
                  <input value={known(photo.caption)} onChange={(event) => updateCaption(phase, event.target.value)} maxLength={100} placeholder={t('Add a short caption')} className="mt-2 w-full rounded-lg border px-2 py-1.5 text-xs" />
                  <button type="button" onClick={() => onChange({ ...proof, [phase]: undefined })} className="mt-1 text-[11px] font-semibold text-red-700">{t('Remove photo')}</button>
                </>
              ) : (
                <label className="mt-2 flex h-32 cursor-pointer items-center justify-center rounded-lg border border-dashed bg-white text-center text-xs font-semibold text-slate-500">
                  {t(phase === 'before' ? 'Upload before photo' : 'Upload after photo')}
                  <input type="file" accept="image/*" onChange={(event) => { void choosePhoto(phase, event.target.files?.[0]); event.currentTarget.value = ''; }} className="sr-only" />
                </label>
              )}
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{known(error)}</p>}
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

