import assert from 'node:assert/strict';
import test from 'node:test';
import { translations, translate, translateKnown } from '../lib/lifemarket/translations.ts';

test('translations have unique keys and matching interpolation parameters', () => {
  const keys = new Set();
  for (const [en, es, zh] of translations) {
    assert.ok(!keys.has(en), `Duplicate key: ${en}`);
    keys.add(en);
    const parameters = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    assert.ok(es && zh, `Missing translation: ${en}`);
    assert.deepEqual(parameters(es), parameters(en), `Spanish parameters: ${en}`);
    assert.deepEqual(parameters(zh), parameters(en), `Chinese parameters: ${en}`);
  }
});

test('interpolates translated messages and preserves unknown user content', () => {
  assert.equal(translate('es', '{zip} is outside Los Angeles.', { zip: '10001' }), '10001 está fuera de Los Ángeles.');
  assert.equal(translate('zh', '{count} pros found', { count: 3 }), '找到 3 位专家');
  assert.equal(translateKnown('es', 'Custom service by a Pro'), 'Custom service by a Pro');
  assert.equal(translate('es', 'Search within {category}', { category: translate('es', 'Plumbing') }), 'Buscar en Plomería');
  assert.equal(translate('zh', 'Search {category} by name or service', { category: translate('zh', 'Plumbing') }), '按名称或服务搜索水管维修');
  assert.equal(translate('es', 'Choose a category and search by ZIP code to find pros.'), 'Elige una categoría y busca por código postal para encontrar profesionales.');
  assert.equal(translate('zh', 'Choose a category and search by ZIP code to find pros.'), '选择服务类别并按邮编搜索专家。');
  assert.equal(translate('zh', '{count} out of 5 stars', { count: 4 }), '5 星中获得 4 星');
});

test('matching pros search button is localized', () => {
  assert.equal(translate('en', 'Show Matching Pros'), 'Show Matching Pros');
  assert.equal(translate('es', 'Show Matching Pros'), 'Ver profesionales coincidentes');
  assert.equal(translate('zh', 'Show Matching Pros'), '查看符合条件的专家');
});

test('notification controls and statuses are localized', () => {
  for (const [key, es, zh] of [
    ['Clear read', 'Borrar leídas', '清除已读'],
    ['No notifications', 'No hay notificaciones', '暂无通知'],
    ['Read', 'Leída', '已读'],
    ['Unread', 'Sin leer', '未读'],
    ['Back to account', 'Volver a la cuenta', '返回账户'],
    ['The related booking could not be found.', 'No se encontró la reserva relacionada.', '找不到相关预约。'],
  ]) {
    assert.equal(translate('es', key), es);
    assert.equal(translate('zh', key), zh);
  }
});

test('booking drawer labels and validation messages change language with interpolated values', () => {
  assert.equal(translate('en', 'Book Now'), 'Book Now');
  assert.equal(translate('es', 'Book Now'), 'Reservar ahora');
  assert.equal(translate('zh', 'Book Now'), '立即预约');
  assert.equal(translate('es', 'Guest Mode'), 'Modo invitado');
  assert.equal(translate('zh', 'CA ZIP'), '加州邮编');
  assert.equal(translate('es', '{label} selected for your next booking.', { label: 'Casa' }), 'Casa seleccionada para tu próxima reserva.');
  assert.equal(translate('zh', '{count} unread', { count: 2 }), '2 条未读');
  assert.equal(translate('es', '{zip} is outside Los Angeles.', { zip: '10001' }), '10001 está fuera de Los Ángeles.');
  assert.equal(translate('es', 'LA ZIP'), 'Código postal de LA');
  assert.equal(translate('zh', 'Los Angeles ZIP code'), '洛杉矶邮编');
  assert.equal(translate('zh', 'Save Los Angeles service addresses to fill booking details quickly.'), '保存洛杉矶服务地址，以便快速填写预约信息。');
  assert.equal(translate('es', 'Could not load notifications: {error}', { error: 'Offline' }), 'No se pudieron cargar las notificaciones: Offline');
});

test('storefront headings and badges use localized title case without changing acronyms', () => {
  for (const [heading, es, zh] of [
    ['Explore Home Project', 'Explora Un Proyecto Para Tu Hogar', '探索家居项目'],
    ['Customer Reviews', 'Reseñas De Clientes', '客户评价'],
  ]) {
    assert.equal(translate('en', heading), heading);
    assert.equal(translate('es', heading), es);
    assert.equal(translate('zh', heading), zh);
    for (const language of ['en', 'es', 'zh']) {
      for (const word of translate(language, heading).match(/\p{L}[\p{L}\p{M}]*/gu) ?? []) {
        assert.equal(word[0], word[0].toLocaleUpperCase(language), `${language}: ${heading}`);
      }
    }
  }
  assert.equal(`${translate('en', 'Better Home Care')} ${translate('en', 'Starts With The Right Pro.')}`, 'Better Home Care Starts With The Right Pro.');
  assert.equal(translate('en', 'Categories'), 'Categories');
  assert.equal(translate('es', 'Categories'), 'Categorías');
  assert.equal(translate('zh', 'Categories'), '服务类别');
  assert.equal(translate('en', 'How Life Market Works'), 'How Life Market Works');
  assert.equal(translate('es', 'How Life Market Works'), 'Cómo Funciona Life Market');
  assert.equal(translate('zh', 'How Life Market Works'), 'Life Market 服务流程');
  assert.equal(translate('en', 'Help'), 'Help');
  assert.equal(translate('es', 'Help'), 'Ayuda');
  assert.equal(translate('zh', 'Help'), '帮助');
  assert.equal(translate('es', 'CA CSLB Licensed'), 'Con Licencia CSLB De California');
  assert.equal(translate('en', 'Compare Verified Pros By ZIP'), 'Compare Verified Pros By ZIP');
  assert.equal(translate('zh', 'Better Home Care'), '更好的家庭服务');
  assert.equal(translate('zh', 'In {place}', { place: 'Hollywood' }), 'Hollywood');
});

test('category descriptions capitalize each word where the language has case', () => {
  const descriptions = [
    'Home & Move-Out Cleaning',
    'AC Maintenance, Cleaning & Installation',
    'Plumbing Repairs & Drain Clearing',
    'Electrical Work & EV Charger Installation',
    'Small Repairs & Installation',
    'Junk Hauling & Yard Maintenance',
  ];
  for (const description of descriptions) {
    assert.ok(translations.some(([key]) => key === description), `Missing translation: ${description}`);
    for (const language of ['en', 'es', 'zh']) {
      const localized = translate(language, description);
      for (const word of localized.match(/\p{L}[\p{L}\p{M}]*/gu) ?? []) {
        assert.equal(word[0], word[0].toLocaleUpperCase(language), `${language}: ${description}`);
      }
    }
  }
  assert.ok(translate('en', descriptions[1]).startsWith('AC '));
});

test('earned Pro badge tiers are localized', () => {
  for (const [tier, es, zh] of [
    ['Bronze Pro', 'Profesional Bronce', '铜牌专家'],
    ['Silver Pro', 'Profesional Plata', '银牌专家'],
    ['Gold Pro', 'Profesional Oro', '金牌专家'],
    ['Badge In Progress', 'Insignia En Progreso', '徽章获取中'],
  ]) {
    assert.equal(translate('es', tier), es);
    assert.equal(translate('zh', tier), zh);
  }
});

test('unverified CSLB notice is localized', () => {
  const notice = 'Regulated trade — CSLB license not verified. Verify licensing before booking.';
  assert.equal(translate('es', notice), 'Oficio regulado: licencia CSLB no verificada. Verifica la licencia antes de reservar.');
  assert.equal(translate('zh', notice), '受监管行业 — CSLB 执照尚未核验，请在预约前核实执照。');
});

test('saved Pros and Gold dashboard messages preserve supplied names and counts', () => {
  assert.equal(translate('en', 'Saved Pros'), 'Saved Pros');
  assert.equal(translate('es', 'Saved Pros'), 'Profesionales guardados');
  assert.equal(translate('zh', 'Saved Pros'), '已收藏的专家');
  assert.equal(translate('es', '{count} saved', { count: 2 }), '2 guardados');
  assert.equal(translate('zh', '{count} saved', { count: 2 }), '已收藏 2 位');
  assert.equal(translate('es', "Open {name}'s Pro profile", { name: 'Maria' }), 'Abrir el perfil profesional de Maria');
  assert.equal(translate('zh', 'Top Tier Reached — Gold Pro'), '已达到最高等级 — 金牌专家');
  assert.equal(translateKnown('es', 'Custom portfolio caption'), 'Custom portfolio caption');
});
