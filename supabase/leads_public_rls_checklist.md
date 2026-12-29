# leads / leads_public RLS doğrulama notu

Bu not mevcut politikaları değiştirmez. Yalnızca doğrulama ve sonraki adımlar içindir.

## Mevcut politikalar (kullanıcı tarafından paylaşıldı)

| Politika | Komut | Rol | Koşul |
| --- | --- | --- | --- |
| INSERT own | INSERT | authenticated | `WITH CHECK (customer_id = auth.uid())` |
| SELECT own | SELECT | authenticated | `USING (customer_id = auth.uid())` |
| Providers can view open leads | SELECT | authenticated | `USING ((status)::text = 'open'::text)` |

## Kod ile eşleşme

- `lib/supabase/leads.ts` içindeki `LEAD_PUBLIC_COLUMNS` 10 kolon içerir: `id, category_id, zip_code, details_json, photo_urls, unlock_count, base_lead_fee_cents, gold_only_until, status, created_at`.
- `LeadPublicRow` arayüzü aynı kolonları içerir. `base_lead_fee_cents` burada opsiyoneldir.
- `lib/lifemarket/lead-types.ts` içindeki `LeadPublic` tipine `base_lead_fee_cents?: number | null` eklendi; `LeadPublicRow` ile hizalandı.
- `createDiscoveryLead` `leads` tablosuna istemci oturumuyla insert yapar; `customer_id` değerinin `auth.uid()` ile eşleşmesi gerekir.
- `app/api/leads/[id]/photos/route.ts` service role ile çalışır ve RLS'i atlar.

## Risk

`SELECT open leads` politikası satır bazlıdır. Açık lead'lerin tüm kolonları (iletişim ve adres alanları dahil, eğer varsa) `authenticated` kullanıcıya görünür. Kolon yetkisi (`GRANT SELECT (...)`) bu sorunu satır bazında çözmez.

## Canlı doğrulama sonuçları (Supabase çıktısı)

- `leads_public` tanımı: `leads` üzerinde public kolonlar, `service_categories` ile `LEFT JOIN` (`base_lead_fee_cents` için) ve `WHERE l.status::text = 'open'::text`.
- `leads` politikaları (üçü de `authenticated`):
  - INSERT "Customers can insert own leads": `WITH CHECK (customer_id = auth.uid())`
  - SELECT "Customers can view own leads": `USING (customer_id = auth.uid())`
  - SELECT "Providers can view open leads": `USING ((status)::text = 'open'::text)`
- `unlock_lead`: `SECURITY DEFINER`, `SET search_path TO 'public'`, `leads` ve `provider_wallets` için `FOR UPDATE` kilidi, idempotent.

Not: "Providers can view open leads" adı provider'a özgü görünse de koşul, rol kısıtı olmadan tüm `authenticated` kullanıcılara açık satırları verir. Bu, satır bazlı tam kolon erişimi riskidir. `leads_public` view'ı kendi filtresini taşıdığı için bu politika view okumaları için gerekli değildir.

## Önerilen model

1. `leads_public` view'ı zaten public kolonlar ve `status` filtresiyle tanımlı. `security_invoker` ayarının kapalı olduğu `reloptions` sorgusuyla teyit edilmeli (canlı çıktı paylaşılmadı).
2. View'ın `authenticated` rolüne `SELECT` yetkisi olduğu `information_schema.role_table_grants` sorgusuyla teyit edilmeli.
3. Uygulama `listPublicLeads` ile yalnızca view'ı okuyor; doğrulama sonrasında "Providers can view open leads" politikasını ayrı bir migration ile kaldırmak değerlendirilebilir. Bu adım bu turda uygulanmadı.

## Salt okunur doğrulama sorguları

```sql
select policyname, cmd, roles, qual, with_check
from pg_policies where tablename = 'leads';

select relname, relrowsecurity, relforcerowsecurity
from pg_class where relname in ('leads');

select pg_get_viewdef('public.leads_public'::regclass, true);
select reloptions from pg_class where relname = 'leads_public';

select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name in ('leads', 'leads_public');

select grantee, table_name, column_name, privilege_type
from information_schema.column_privileges
where table_schema = 'public' and table_name in ('leads', 'leads_public');

select proname, prosecdef from pg_proc where proname = 'unlock_lead';
```

## Kontrol listesi

- [ ] INSERT politikası yalnızca `authenticated` için ve `customer_id = auth.uid()` koşuluyla geçerli.
- [ ] SELECT own politikası değişmedi.
- [x] Open-leads politikası doğrulandı: `(status)::text = 'open'::text`.
- [x] `leads_public` kolonları `LEAD_PUBLIC_COLUMNS` ile eşleşiyor (`base_lead_fee_cents` view'da `service_categories` join'inden geliyor).
- [x] `LeadPublic` tipine `base_lead_fee_cents` eklendi (opsiyonel).
- [x] `leads_public` üzerinde `security_invoker` kapalı: `reloptions = NULL`. View, sahibinin yetkisiyle çalışır.
- [x] `leads_public` için `anon` ve `authenticated` rollerinde `SELECT` açık (`role_table_grants`). Bkz. bulgu 2.
- [ ] `leads` için `authenticated` rolüne `SELECT`/`INSERT` tablo yetkisi yok (bulgu 1). Bu doğrulanmadan INSERT ve SELECT own politikalarının çalıştığı varsayılamaz.
- [ ] Open-leads politikası kaldırılmadan önce `leads_public` sonuçları doğrulandı.
- [x] `unlock_lead` fonksiyonunun `SECURITY DEFINER` olduğu doğrulandı.

## Bulgular (son canlı çıktılar)

1. **`leads` tablo yetkisi eksik görünüyor.** `role_table_grants` çıktısında `leads` için `SELECT` ve `INSERT` yok; yalnızca `REFERENCES`, `TRIGGER`, `TRUNCATE` var. `column_privileges` de `leads` için `SELECT` göstermedi. Sonuç: `authenticated` rolü, RLS politikaları olsa bile `leads` üzerinde INSERT ve SELECT yapamayabilir. Bu durumda `createDiscoveryLead` (`lib/supabase/leads.ts`) `42501 permission denied` hatası alır. Bu bir tahmindir; gerçek davranış uygulamadan bir test insert'ü ile doğrulanmalıdır.
2. **`leads_public` anonim kullanıcıya açık.** `anon` rolü view'da `SELECT` yetkisine sahip. View yalnızca açık lead'leri döndürür ancak `zip_code`, `details_json`, `photo_urls` ve `unlock_count` alanları anonim kullanıcıya görünür. Bu bilinçli bir tasarım değilse, `anon` yetkisinin kaldırılması gerekir. Uygulama `listPublicLeads` çağrısını giriş yapmış Pro kullanıcılar için yapıyor, bu yüzden `anon` yetkisi uygulama tarafından gerekli değil.
3. **`reloptions = NULL`.** `security_invoker` kapalı. View sahibinin yetkisiyle çalışır; bu tasarımla uyumlu.
4. **`unlock_lead` `SECURITY DEFINER`.** Özet doğrulandı; tam gövde repoda yok.

## Sınırlamalar

- Repoda `leads` tablosu ve `leads_public` view'ı için `create` ifadesi bulunamadı. Tanımlar canlı veritabanında olabilir.
- `unlock_lead` fonksiyonunun tam SQL gövdesi repoda ve paylaşılan çıktılarda yok; yalnızca özeti (SECURITY DEFINER, FOR UPDATE, idempotent) doğrulandı.
- `column_privileges` çıktısı kısmi: `leads_public` için `SELECT` açık, `leads` için yalnızca `REFERENCES` görünüyor. `leads` için tablo düzeyi `SELECT` yetkisi `role_table_grants` sorgusuyla ayrıca doğrulanmalı.
- `reloptions` (`security_invoker`) çıktısı paylaşılmadı; ayrı kontrol edilecek.
- Bu not canlı veritabanını değiştirmez; yalnızca yukarıdaki sorgularla doğrulama yapılmasını önerir.
