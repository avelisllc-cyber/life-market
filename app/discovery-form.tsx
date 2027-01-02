"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createDiscoveryLead, uploadLeadPhotos } from "@/lib/supabase/leads";
import { isValidLosAngelesZip } from "@/lib/lifemarket/la-area";
import { getLeadCopy } from "@/lib/lifemarket/lead-copy";
import type { DiscoveryLeadInput } from "@/lib/lifemarket/lead-types";
import { useLanguage } from "./language-provider";

type DiscoveryCategory = "roof-replacement" | "exterior-painting";

// service_categories.id values in the live Supabase schema.
const CATEGORY_IDS: Record<DiscoveryCategory, number> = {
  "roof-replacement": 4,
  "exterior-painting": 3,
};

const CATEGORY_OPTIONS: DiscoveryCategory[] = ["roof-replacement", "exterior-painting"];

// Stored verbatim in details_json.material; labels come from lead-copy.
const CATEGORY_MATERIALS: Record<DiscoveryCategory, string[]> = {
  "roof-replacement": ["asphalt-shingle", "tile", "metal", "flat-membrane"],
  "exterior-painting": ["stucco", "wood-siding", "fiber-cement", "brick-masonry"],
};

const MAX_PHOTO_URLS = 10;

export default function DiscoveryForm({
  onClose,
  onSubmitted,
}: {
  onClose: () => void;
  onSubmitted?: (leadId: string) => void;
}) {
  const { language } = useLanguage();
  const copy = getLeadCopy(language);
  const [category, setCategory] = useState<DiscoveryCategory>("roof-replacement");
  const [zip, setZip] = useState("");
  const [sqFt, setSqFt] = useState("");
  const [material, setMaterial] = useState("");
  const [stories, setStories] = useState("1");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [pendingLeadId, setPendingLeadId] = useState<string | null>(null);
  const [submittedLeadId, setSubmittedLeadId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previews = useMemo(() => photoFiles.map((file) => URL.createObjectURL(file)), [photoFiles]);

  useEffect(() => {
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [previews]);

  function handleFilesChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith("image/"));
    event.target.value = "";
    const room = MAX_PHOTO_URLS - photoFiles.length;
    if (picked.length > room) setError(copy.errPhotoCount(MAX_PHOTO_URLS));
    setPhotoFiles([...photoFiles, ...picked.slice(0, Math.max(0, room))]);
  }

  function removePhoto(index: number) {
    setPhotoFiles(photoFiles.filter((_, i) => i !== index));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const trimmedZip = zip.trim();
    const sq = Number(sqFt);
    const floors = Number(stories);

    if (!isValidLosAngelesZip(trimmedZip)) return setError(copy.errZip);
    if (!Number.isFinite(sq) || sq <= 0) return setError(copy.errSqFt);
    if (!material) return setError(copy.errMaterial);
    if (!Number.isInteger(floors) || floors < 1 || floors > 5) return setError(copy.errStories);

    setSubmitting(true);
    try {
      // Reuse the lead from a previous attempt so a photo retry does not create a duplicate.
      let leadId = pendingLeadId;
      if (!leadId) {
        const payload: DiscoveryLeadInput = {
          category_id: CATEGORY_IDS[category],
          zip_code: trimmedZip,
          details_json: { sq_ft: Math.round(sq), material, stories: floors },
          // Photos are attached after the lead exists (see uploadLeadPhotos below).
          photo_urls: [],
        };
        const result = await createDiscoveryLead(payload);
        if (!result.ok) {
          if (result.code === "NOT_CONFIGURED") return setError(copy.errNotConfigured);
          if (result.code === "LOGIN_REQUIRED") return setError(copy.errLoginRequired);
          return setError(copy.errSubmit);
        }
        leadId = result.id;
        setPendingLeadId(leadId);
      }
      if (photoFiles.length > 0) {
        try {
          await uploadLeadPhotos(leadId, photoFiles);
        } catch {
          // Lead is kept; the user can press submit again to retry the photo upload.
          return setError(copy.errUpload);
        }
      }
      setPendingLeadId(null);
      onSubmitted?.(leadId);
      setSubmittedLeadId(leadId);
    } catch {
      setError(copy.errSubmit);
    } finally {
      setSubmitting(false);
    }
  }

  function resetForm() {
    setCategory("roof-replacement");
    setZip("");
    setSqFt("");
    setMaterial("");
    setStories("1");
    setPhotoFiles([]);
    setError("");
    setSubmittedLeadId(null);
  }

  if (submittedLeadId) {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="discovery-success-title" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 max-md:z-[75] max-md:mb-0">
        <div className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 text-center shadow-xl">
          <div aria-hidden="true" className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl font-bold text-emerald-700">✓</div>
          <h2 id="discovery-success-title" className="text-lg font-bold text-slate-900">{copy.requestReceived}</h2>
          <p className="text-sm text-slate-600">{copy.requestReceivedBody}</p>
          <p className="text-xs font-semibold text-slate-500">{copy.requestNumber(submittedLeadId.slice(0, 8).toUpperCase())}</p>
          <div className="flex justify-center gap-2 pt-2">
            <button type="button" onClick={resetForm} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">{copy.sendAnother}</button>
            <button type="button" onClick={() => { resetForm(); onClose(); }} className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">{copy.done}</button>
          </div>
        </div>
      </div>
    );
  }

  const inputClass = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm";

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="discovery-form-title" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 max-md:z-[75] max-md:mb-0">
      <form onSubmit={handleSubmit} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl max-md:max-h-[92dvh] max-md:overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <h2 id="discovery-form-title" className="text-lg font-bold text-slate-900">{copy.discoveryTitle}</h2>
          <button type="button" onClick={onClose} aria-label={copy.close} className="rounded-full px-2 py-1 text-lg leading-none text-slate-500 hover:bg-slate-100">×</button>
        </div>
        <label className="block text-sm font-semibold text-slate-800">
          {copy.categoryLabel}
          <select value={category} onChange={(e) => { setCategory(e.target.value as DiscoveryCategory); setMaterial(""); }} className={inputClass}>
            {CATEGORY_OPTIONS.map((id) => (
              <option key={id} value={id}>{copy.categories[id]}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          {copy.zipLabel}
          <input value={zip} onChange={(e) => setZip(e.target.value)} inputMode="numeric" maxLength={5} placeholder="90012" className={`${inputClass} max-sm:text-base`} required />
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          {copy.sqFtLabel}
          <input value={sqFt} onChange={(e) => setSqFt(e.target.value)} inputMode="numeric" placeholder={copy.sqFtPlaceholder} className={inputClass} required />
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          {copy.materialLabel}
          <select value={material} onChange={(e) => setMaterial(e.target.value)} className={inputClass} required>
            <option value="">{copy.selectPlaceholder}</option>
            {CATEGORY_MATERIALS[category].map((value) => (
              <option key={value} value={value}>{copy.materials[value]}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          {copy.storiesLabel}
          <select value={stories} onChange={(e) => setStories(e.target.value)} className={inputClass}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="block text-sm font-semibold text-slate-800">
          {copy.photosLabel}
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFilesChange} disabled={submitting} className="sr-only" tabIndex={-1} aria-hidden="true" />
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={submitting || photoFiles.length >= MAX_PHOTO_URLS} className="rounded-full border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60">{copy.choosePhotos}</button>
            <span className="text-xs font-normal text-slate-500">{copy.photosCount(photoFiles.length, MAX_PHOTO_URLS)}</span>
          </div>
          <span className="mt-1 block text-xs font-normal text-slate-500">{copy.photosHelp}</span>
        </div>
        {previews.length > 0 && (
          <ul className="grid grid-cols-5 gap-2">
            {previews.map((src, index) => (
              <li key={src} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" className="h-16 w-full rounded-lg object-cover" />
                <button type="button" onClick={() => removePhoto(index)} disabled={submitting} aria-label={copy.removePhoto} className="absolute -right-1 -top-1 rounded-full bg-white px-1.5 text-xs font-bold text-slate-700 shadow">×</button>
              </li>
            ))}
          </ul>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">{copy.cancel}</button>
          <button type="submit" disabled={submitting} className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
            {submitting ? copy.uploading : copy.submit}
          </button>
        </div>
      </form>
    </div>
  );
}
