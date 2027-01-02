// Moves photos that are saved as text in the database into private storage.
//
//   node scripts/move-photos-to-storage.mjs          only counts, writes nothing
//   node scripts/move-photos-to-storage.mjs --apply  moves them
//
// Run supabase/photo_text_backup.sql first. A row is changed only after its
// file was uploaded, downloaded again and found identical. Safe to run again.
// Photo data and keys are never printed.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  CHAT_PHOTO_BUCKET,
  PORTFOLIO_PHOTO_BUCKET,
  chatPhotoPath,
  readPhotoForUpload,
  uploadPrivatePhoto,
} from '../lib/lifemarket/photo-storage.ts';

const PROOF_BUCKET = 'booking-proofs';
const PAGE = 5;

const isText = (value) => typeof value === 'string' && value.startsWith('data:');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);
// The proof bucket has no GIF.
const proofTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Uploads one photo and proves the stored file is the same. Throws if not. */
async function store(client, bucket, path, photo) {
  const error = await uploadPrivatePhoto(client, bucket, path, photo.bytes, photo.mimeType);
  if (error) throw new Error(`upload failed: ${error}`);
  const { data, error: readError } = await client.storage.from(bucket).download(path);
  if (readError || !data) throw new Error(`could not read the file back: ${readError?.message ?? 'no data'}`);
  if (!Buffer.from(await data.arrayBuffer()).equals(Buffer.from(photo.bytes))) {
    throw new Error('the stored file is different; the row was not changed');
  }
}

/**
 * Each source turns one row into its new value. `move` returns the replacement
 * for a single text photo, or a reason why it stays as it is.
 */
const SOURCES = [
  {
    name: 'chat messages',
    table: 'messages',
    column: 'attachments',
    select: 'id, booking_id, attachments',
    async change(row, move) {
      if (!Array.isArray(row.attachments)) return null;
      const next = [];
      for (const [index, item] of row.attachments.entries()) {
        if (!isText(item?.dataUrl)) {
          next.push(item);
          continue;
        }
        const moved = await move(item.dataUrl, CHAT_PHOTO_BUCKET, (photo) =>
          chatPhotoPath(row.booking_id, row.id, index, photo.extension));
        if (!moved) {
          next.push(item);
          continue;
        }
        const kept = { ...item, mimeType: moved.mimeType, path: moved.path };
        delete kept.dataUrl;
        next.push(kept);
      }
      return next;
    },
  },
  {
    name: 'Pro portfolios',
    table: 'pros',
    column: 'portfolio',
    select: 'id, user_id, portfolio',
    async change(row, move) {
      if (!Array.isArray(row.portfolio)) return null;
      const next = [];
      for (const item of row.portfolio) {
        const moved = isText(item?.imageDataUrl) && await move(item.imageDataUrl, PORTFOLIO_PHOTO_BUCKET,
          (photo) => `${row.user_id ?? row.id}/${digest(photo.bytes)}.${photo.extension}`);
        if (!moved) {
          next.push(item);
          continue;
        }
        const kept = { ...item, path: moved.path };
        delete kept.imageDataUrl;
        next.push(kept);
      }
      return next;
    },
  },
  {
    name: 'before/after proof on bookings',
    table: 'bookings',
    column: 'checklist_state',
    select: 'id, checklist_state',
    async change(row, move) {
      const proof = row.checklist_state?.serviceProof;
      if (!proof) return null;
      const next = { ...proof };
      for (const kind of ['before', 'after']) {
        if (!isText(proof[kind]?.dataUrl)) continue;
        const moved = await move(proof[kind].dataUrl, PROOF_BUCKET,
          (photo) => `bookings/${row.id}/${kind}-${digest(photo.bytes)}.${photo.extension}`, proofTypes);
        if (moved) next[kind] = { ...proof[kind], dataUrl: '', path: moved.path };
      }
      return { ...row.checklist_state, serviceProof: next };
    },
  },
];

export async function movePhotos(client, { apply = false, log = console.log } = {}) {
  const totals = { found: 0, moved: 0, skipped: 0, failed: 0 };

  for (const source of SOURCES) {
    const counts = { found: 0, moved: 0, skipped: 0, failed: 0 };
    for (let start = 0; ; start += PAGE) {
      const { data: rows, error } = await client.from(source.table)
        .select(source.select).order('id', { ascending: true }).range(start, start + PAGE - 1);
      if (error) throw new Error(`Could not read ${source.table}: ${error.message}`);
      if (!rows?.length) break;

      for (const row of rows) {
        let ready = 0;
        const move = async (dataUrl, bucket, pathFor, types) => {
          counts.found += 1;
          const photo = readPhotoForUpload(dataUrl);
          if (!photo.ok || (types && !types.has(photo.mimeType))) {
            counts.skipped += 1;
            log(`  left as text: ${source.name} ${row.id}: ${photo.ok ? 'type not allowed' : photo.error}`);
            return null;
          }
          if (!apply) return null;
          const path = pathFor(photo);
          await store(client, bucket, path, photo);
          ready += 1;
          return { path, mimeType: photo.mimeType };
        };
        try {
          const next = await source.change(row, move);
          if (!apply || ready === 0) continue;
          const { data: changed, error: writeError } = await client.from(source.table)
            .update({ [source.column]: next }).eq('id', row.id).select('id');
          if (writeError || changed?.length !== 1) {
            throw new Error(`the row was not changed: ${writeError?.message ?? 'not found'}`);
          }
          counts.moved += ready;
        } catch (reason) {
          counts.failed += 1;
          log(`  FAILED: ${source.name} ${row.id}: ${reason.message}`);
        }
      }
      if (rows.length < PAGE) break;
    }
    log(`${source.name}: ${counts.found} found, ${counts.moved} moved, ${counts.skipped} left as text, ${counts.failed} rows failed`);
    for (const key of Object.keys(totals)) totals[key] += counts[key];
  }
  return totals;
}

async function main() {
  const apply = process.argv.includes('--apply');
  for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (.env.local).');
    process.exitCode = 1;
    return;
  }
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  console.log(`Database: ${new URL(url).host}`);
  console.log(apply ? 'Moving photos.' : 'Dry run: nothing is written. Add --apply to move them.');
  const totals = await movePhotos(client, { apply });
  console.log(`Total: ${totals.found} found, ${totals.moved} moved, ${totals.skipped} left as text, ${totals.failed} rows failed`);
  if (totals.failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((reason) => {
    console.error(reason.message);
    process.exitCode = 1;
  });
}
