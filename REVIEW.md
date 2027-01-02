# LifeCrew inceleme raporu

Hiçbir proje dosyasını değiştirmedim. **En acil üç konu:** takvim geçmiş günleri gösteriyor, veritabanı kuralları fazla gevşek ve Pro ödemeleri çalışmıyor.

**Sınırlar:**
- Canlı Supabase veritabanına bakmadım. RLS (kim hangi satırı görebilir veya değiştirebilir) bulguları projedeki SQL dosyalarına ve senin leads kontrol notlarına dayanıyor.
- Rezervasyon penceresini tarayıcıda açamadım, çünkü sayfada "Book" düğmesi çıkmadı. O pencereyle ilgili bulgular koddan geliyor.

## 🔴 Kritik

**1. Takvim sabit bir tarihe bağlı**
- **Dosyalar:** [app/page.tsx:1260](app/page.tsx#L1260), [app/api/bookings/route.ts:150](app/api/bookings/route.ts#L150)
- **Sorun:** Başlangıç günü koda 13 Aralık 2026 olarak yazılmış. Bugün 2 Ocak 2027, yani varsayılan tarih geçmişte kalıyor. Şubat ortasına doğru seçilebilecek gün de kalmayacak.
- **Etki:** Sunucu geçmiş tarihi reddetmiyor. Müşteri geçmiş bir gün için ödeme yapabilir.
- **Çözüm:** Los Angeles saatine göre bugünün tarihini kullan, sunucuda da kontrol et.

**2. Pro kendi kendini onaylayabilir**
- **Dosyalar:** [phase_af_stripe_connect_payouts.sql:36](supabase/migrations/phase_af_stripe_connect_payouts.sql#L36), [phase_e_schema_rls.sql:944](supabase/migrations/phase_e_schema_rls.sql#L944)
- **Sorun:** Pro, kendi satırındaki neredeyse her alanı değiştirebiliyor: onay durumu, lisans, sigorta, puan, Stripe hesabı.
- **Etki:** Kötü niyetli biri kaydolup admin onayı olmadan yayına çıkabilir.
- **Çözüm:** Bu alanları yalnızca sunucu ve admin değiştirebilsin.

**3. Sahte veya ödenmemiş rezervasyon oluşturulabilir**
- **Dosyalar:** [phase_l_checkout_commission.sql:27](supabase/migrations/phase_l_checkout_commission.sql#L27), [phase_e_schema_rls.sql:1012](supabase/migrations/phase_e_schema_rls.sql#L1012), [lib/dataService.ts](lib/dataService.ts)
- **Sorun:** Müşteri, ödeme yapmadan "onaylandı" veya "tamamlandı" durumunda kayıt ekleyebiliyor. Pro da müşteri onayı olmadan işi "tamamlandı" yapabiliyor.
- **Etki:** Sahte yorumlar yazılabilir, Pro'ların takvimi kapatılabilir, sahte Pro alacağı oluşabilir.
- **Çözüm:** Rezervasyon yazma işlemlerini sunucu API'lerine taşı, tarayıcıdan doğrudan yazmayı kapat.

**4. Pro'lara ödeme hiç gitmiyor**
- **Dosya:** [app/api/payouts/release/route.ts:79](app/api/payouts/release/route.ts#L79)
- **Sorun:** Kod önce durumu `available` yapıyor, sonra eski durumu (`pending_clearance`) arıyor ve bulamıyor. Ödeme takılı kalıyor ama cevap "başarılı" diyor.
- **Ek sorunlar:**
  - Kod, veritabanının izin vermediği durum adları kullanıyor.
  - Çift ödemeyi önleyen Stripe anahtarı (`idempotencyKey`) yok.
  - Müşterinin ödeyip ödemediği kontrol edilmiyor.
  - Projede bu adresi çağıran zamanlanmış bir görev bulamadım.
- **Dikkat:** Önce 2, 3 ve 5'i düzelt. Bu hata şu an sahte rezervasyonlara para çıkmasını da engelliyor.

**5. Ödeme fonksiyonları fazla açık**
- **Dosyalar:** [phase_af_stripe_connect_payouts.sql:47](supabase/migrations/phase_af_stripe_connect_payouts.sql#L47), [phase_ac_completion_atomic.sql:91](supabase/migrations/phase_ac_completion_atomic.sql#L91)
- **Sorun:** `mark_provider_payout_settled`, ödeme numarasını bilen herkes tarafından çağrılabiliyor. Bir Pro kendi numarasını görebildiği için ödeme durumunu değiştirebilir.
- **Çözüm:** `REVOKE ... FROM PUBLIC` ile yetkiyi kaldır, yalnızca `service_role` kullansın.

**6. Eski SQL dosyası tehlikeli**
- **Dosya:** [supabase/schema.sql:92](supabase/schema.sql#L92)
- **Sorun:** İçindeki demo kuralları rezervasyonları ve mesajları herkese açıyor.
- **Çözüm:** Sil veya arşivle. Canlı veritabanında bu kuralların olmadığını da kontrol et.

## 🟠 Önemli

### Güvenlik ve gizlilik

**7. Pro'ların özel bilgileri herkese açık.** [phase_e_schema_rls.sql:939](supabase/migrations/phase_e_schema_rls.sql#L939)
Giriş yapmayan biri onaylı Pro'ların Stripe hesap numarasını ve kimlik belgesi dosya yollarını okuyabiliyor. Belgelerin kendisi gizli alanda. Yalnızca gerekli alanları gösteren bir görünüm (view) kullan.

**8. Müşteri talepleri fazla görünür.** [leads_public_rls_checklist.md](supabase/leads_public_rls_checklist.md)
- Giriş yapan herkes açık taleplerin tüm alanlarını okuyabiliyor.
- Giriş yapmayanlar da posta kodu, ayrıntı ve fotoğrafları görebiliyor.
- `leads` tabloları projedeki migration dosyalarında tanımlı değil.

**9. Girişsiz ödeme adresi.** [capture-payment/route.ts](app/api/stripe/capture-payment/route.ts)
Kimlik kontrolü yok ve kullanan bir yer bulamadım. Silmek en doğrusu.

**10. E-postaya zararlı içerik girebilir.** [payment-emails.ts:82](lib/lifemarket/payment-emails.ts#L82)
Müşteri adı temizlenmeden e-postaya konuyor, yani biri adına sahte bağlantı yazabilir. Ayrıca makbuzdaki adres hep boş çıkıyor.

**11. "Doğrulandı" rozetleri yanıltıcı.** [pro-admin-console.tsx:704](app/pro-admin-console.tsx#L704), [app/admin/page.tsx:398](app/admin/page.tsx#L398)
Pro kutuyu işaretleyince sigortası doğrulanmış sayılıyor. Lisans numarası varsa, onay sırasında lisans da doğrulanmış oluyor. Bu hukuki risk yaratabilir.

**12. Pro'ya gereğinden fazla veri gidiyor.** [api/pro/bookings/route.ts:55](app/api/pro/bookings/route.ts#L55)
Müşterinin e-postası ve Stripe numaraları da gönderiliyor. Yalnızca gereken alanları seç.

**13. Ana veritabanı anahtarı şifre gibi kullanılıyor.** [payouts/release/route.ts:23](app/api/payouts/release/route.ts#L23)
Zamanlanmış görev için ayrı bir gizli anahtar oluştur.

**14. Rezervasyon denemesinde sınır yok.** [app/api/bookings/route.ts](app/api/bookings/route.ts)
Biri 15 dakikalık geçici rezervasyonları tekrar tekrar açıp bir Pro'nun takvimini kapatabilir.

**15. Android ayarları gevşek.** [AndroidManifest.xml](android/app/src/main/AndroidManifest.xml)
Şifresiz bağlantıya ve uygulama verisinin yedeklenmesine izin veriyor. Yayın sürümünde ikisini de kapat.

**16. Çıkış yapınca veriler cihazda kalıyor.** [lib/dataService.ts:199](lib/dataService.ts#L199)
Rezervasyon, adres ve mesajlar tarayıcıdan ancak başka biri giriş yapınca siliniyor. Ortak cihazlarda risklidir.

### Rezervasyon akışı

**17. Müşteri önce onaylarsa Pro takılıyor.** [bookings/complete/route.ts:107](app/api/bookings/complete/route.ts#L107), [app/page.tsx:5779](app/page.tsx#L5779)
Pro artık "iş bitti" diyemiyor ve 72 saat bekliyor. API eski durumu döndürdüğü için ekran da güncellenmiyor.

**18. Pro, hizmet gününden önce "bitti" diyebiliyor.** [bookings/complete/route.ts](app/api/bookings/complete/route.ts)
72 saat sonra iş otomatik tamamlanıyor. Tarih kontrolü ekle.

**19. Müşteri için iptal yolu yok.** [app/page.tsx:9045](app/page.tsx#L9045), [terms/page.tsx:89](app/legal/terms/page.tsx#L89)
Metinlerde iptal ücreti anlatılıyor ama iptal düğmesi veya API'si bulamadım.

**20. Stripe kaydından sonra 404 çıkıyor.** [connect/onboard/route.ts:134](app/api/stripe/connect/onboard/route.ts#L134)
Pro, var olmayan `/pro-dashboard` sayfasına gönderiliyor.

**21. Profil adını değiştirmek hesabı bozuyor.** [supabase-account.tsx:237](app/supabase-account.tsx#L237), [account-profile.ts:77](lib/supabase/account-profile.ts#L77)
Ad tek yerde değişiyor. Sonraki girişte sistem uyumsuzluğu düzeltmeye çalışıyor, ama yetkisi olmadığı için hata veriyor.

**22. İade ve itirazlar eksik.** [stripe/webhook/route.ts:125](app/api/stripe/webhook/route.ts#L125), [payouts/release/route.ts:60](app/api/payouts/release/route.ts#L60)
- Stripe panelinden yapılan iadeler ve banka itirazları işlenmiyor.
- Kısmi iade, Pro ödemesini süresiz durduruyor.

**23. Ödeme alınıp rezervasyon kaybolursa kimse uyarılmıyor.** [lib/checkout-reconciliation.ts](lib/checkout-reconciliation.ts)
Hata yalnızca sunucu kaydına yazılıyor. Admin'e e-posta gitmeli veya otomatik iade yapılmalı.

### Mobil (768px altı)

320, 375, 430 ve 767px genişlikte ölçtüm. Yatay kaydırma sorunu yok.

**24. Tanıtım ekranı her sayfada tekrar çıkıyor (ölçtüm).** [onboarding-flow.tsx:200](app/onboarding-flow.tsx#L200)
"Görüldü" bilgisi kaydediliyor ama okunmuyor. Koda göre Stripe'tan dönüşte ve şifre sıfırlamada da çıkar. Yorumda bilerek yapıldığı yazıyor, yine de müşteri kaybettirebilir.

**25. Alt menü rezervasyon düğmelerini kapatabilir (koddan).** [mobile-bottom-nav.tsx:251](app/mobile-bottom-nav.tsx#L251), [app/page.tsx:8332](app/page.tsx#L8332)
Alt menü, rezervasyon penceresinin üstünde duruyor. "Book Now" düğmesi altında kalabilir. Gerçek telefonda kontrol et.

**26. 320px'te ana bölüm 18px taşıyor (ölçtüm).** [app/page.tsx](app/page.tsx)
Küçük telefonlarda sağ kenar kesiliyor. Diğer üç genişlikte sorun yok.

### Performans

**27. Logo 1,17 MB.** [site-header.tsx:23](app/site-header.tsx#L23)
Ekranda en fazla 80px görünüyor. Küçük bir WebP veya SVG yap.

**28. Mesajlar tek tek yükleniyor.** [lib/dataService.ts:371](lib/dataService.ts#L371)
Her rezervasyon için ayrı sorgu gidiyor. Ayrıca alt menü, başlık ve sayfa aynı veriyi ayrı ayrı istiyor.

**29. Fotoğraflar veritabanına metin olarak yazılıyor.** [media-ui.tsx:53](app/media-ui.tsx#L53)
Her biri 5 MB'a kadar çıkabiliyor ve veritabanını şişirir. Supabase Storage kullan.

## 🟡 Küçük

- **30. Çok büyük dosyalar:** [app/page.tsx](app/page.tsx) 9.138 satır, [lib/dataService.ts](lib/dataService.ts) 1.820 satır. Parçalara bölmek hataları azaltır.
- **31. SQL sırası belirsiz:** [SUPABASE_SETUP.md](SUPABASE_SETUP.md) yalnızca X aşamasına kadar anlatıyor. Sonraki dosyaların sırası yazılmamış.
- **32. Gereksiz dosyalar Git'te:** [current_dump.txt](current_dump.txt) ve [tmp_tsc.txt](tmp_tsc.txt) gibi geçici çıktılar var.
- **33. Test komutu yok:** Testler var ama [package.json](package.json) içinde `npm test` tanımlı değil.
- **34. Kullanıcı numaraları konsola yazılıyor:** [lib/dataService.ts:351](lib/dataService.ts#L351). Yayında kaldır.
- **35. Admin e-postası koda yazılmış:** [admin-access.ts](lib/supabase/admin-access.ts). Rol kullanmak daha güvenli.
- **36. Güvenlik başlıkları yok:** [next.config.ts](next.config.ts). Sitenin başka sitelere gömülmesini engelleyen ayarlar eklenmeli.
- **37. Küçük yazı ve bağlantılar:** [site-header.tsx](app/site-header.tsx). Başlıkta 9–10px yazılar, sayfa altında 16px yüksekliğinde bağlantılar var. Posta kodu alanının yazısı da 16px'ten küçük, bu yüzden iPhone ekranı yakınlaştırabilir.

## ✅ İyi olanlar

- Git'teki dosyalarda ve geçmişte açığa çıkmış anahtar bulmadım.
- Fiyat sunucuda yeniden hesaplanıyor.
- Stripe bildirimlerinin imzası ve admin API'lerinde yetki kontrol ediliyor.
- TypeScript temiz, 146 testin hepsi geçti, ESLint'te 0 hata ve 4 uyarı var, `npm audit` 0 açık buldu. `next build` çalıştırmadım.

## Önerdiğim sıra

1. Takvim tarihi (1)
2. Veritabanı yetkileri (2, 3, 5, 6, 7, 8)
3. Pro ödemeleri (4, 13, 22)
4. Tamamlama ve iptal akışı (17, 18, 19)
5. Mobil sorunlar (24, 25) ve logo (27)

İstersen 1 numaradan başlayayım: küçük bir değişiklik ve müşteriyi bugün etkiliyor.
