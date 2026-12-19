import assert from 'node:assert/strict';
import test from 'node:test';
import { filterHelpFaqs } from '../lib/lifemarket/help.ts';
import { translate } from '../lib/lifemarket/translations.ts';

const search = (audience, query, language = 'en') =>
  filterHelpFaqs(audience, query, (key) => translate(language, key));

test('filters questions, answers, and categories in the selected language', () => {
  assert.ok(search('customers', '  stripe  ').some((faq) => faq.category === 'payments'));
  assert.ok(search('pros', '18%').some((faq) => faq.question === 'What commission rates apply to Pros?'));
  assert.ok(search('customers', 'insignias', 'es').some((faq) => faq.category === 'verification'));
  assert.ok(search('customers', '争议', 'zh').some((faq) => faq.category === 'support'));
  assert.deepEqual(search('customers', 'no-such-topic'), []);
});

test('shows audience-specific questions without losing shared help', () => {
  const customers = search('customers', '');
  const pros = search('pros', '');
  assert.ok(customers.some((faq) => faq.question === 'How do I book a Pro in Los Angeles?'));
  assert.ok(!pros.some((faq) => faq.question === 'How do I book a Pro in Los Angeles?'));
  assert.ok(pros.some((faq) => faq.question === 'What commission rates apply to Pros?'));
  assert.ok(!customers.some((faq) => faq.question === 'What commission rates apply to Pros?'));
  assert.ok(pros.some((faq) => faq.category === 'support'));
  assert.ok(customers.some((faq) => faq.category === 'support'));
});
