import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyQueryIntent } from '../../src/search/intents.js';
import {
  ACTIVE_TRIAL_STATUSES,
  ENROLLING_BY_INVITATION_STATUSES,
  RECRUITING_TRIAL_STATUSES,
  allowedTrialStatuses,
  detectTrialStatusIntent,
  docVerifiedCountries,
  hasExplicitTrialWords,
  resolveSearchPolicy,
} from '../../src/search/source-policy.js';

function policyFor(query, explicitSourceType = 'all') {
  const intentInfo = classifyQueryIntent(query, 'en');
  return resolveSearchPolicy({ intentInfo, query, explicitSourceType });
}

test('source policy maps clear intents to hard source filters', () => {
  const country = policyFor('Duchenne clinical trials in Turkey');
  assert.deepEqual(country.sourceTypes, ['clinical_trial']);
  assert.deepEqual(country.countries, ['TR']);
  assert.equal(country.reason, 'country_clinical_research');

  assert.deepEqual(policyFor('NCT04906460').sourceTypes, ['clinical_trial']);
  const exonTrial = policyFor('exon 53 skipping trial');
  assert.deepEqual(exonTrial.sourceTypes, ['clinical_trial']);
  assert.deepEqual(policyFor('what is exon skipping').sourceTypes, ['dictionary']);
  assert.deepEqual(policyFor('exon 44 deletion').sourceTypes, ['tool']);
  assert.deepEqual(policyFor('latest Duchenne research results').sourceTypes, ['article', 'clinical_trial']);
  assert.deepEqual(policyFor("Aziz's story").sourceTypes, ['article']);
  assert.deepEqual(policyFor('daily care for Duchenne muscular dystrophy').sourceTypes, ['article']);
  assert.deepEqual(policyFor('ELEVIDYS gene therapy').sourceTypes, ['article', 'clinical_trial']);
  assert.equal(policyFor('Duchenne muscular dystrophy').sourceTypes, null);
});

test('active/recruiting trial queries use verified status filters without guaranteeing eligibility', () => {
  const recruiting = policyFor('recruiting Duchenne clinical trials in Turkey');
  assert.deepEqual(recruiting.sourceTypes, ['clinical_trial']);
  assert.deepEqual(recruiting.countries, ['TR']);
  assert.deepEqual(recruiting.statuses, RECRUITING_TRIAL_STATUSES);
  assert.deepEqual(RECRUITING_TRIAL_STATUSES, ['Recruiting']);
  const active = policyFor('active Duchenne clinical trials in Turkey');
  assert.deepEqual(active.statuses, ACTIVE_TRIAL_STATUSES);
  assert.equal(allowedTrialStatuses('Duchenne clinical trials in Turkey'), null);
  assert.deepEqual(allowedTrialStatuses('hasta alan DMD klinik denemeleri'), RECRUITING_TRIAL_STATUSES);
  assert.deepEqual(allowedTrialStatuses('recruiting Duchenne trials'), RECRUITING_TRIAL_STATUSES);
  // Explicit invitation-only wording takes precedence over generic recruiting words.
  assert.deepEqual(allowedTrialStatuses('recruiting or enrolling by invitation in Turkey'), ENROLLING_BY_INVITATION_STATUSES);
});

test('Recruiting, EnrollingByInvitation, active and center patient-acceptance intents are separated', () => {
  const invitation = policyFor('Duchenne trials enrolling by invitation in Turkey');
  assert.deepEqual(invitation.statuses, ENROLLING_BY_INVITATION_STATUSES);
  assert.deepEqual(ENROLLING_BY_INVITATION_STATUSES, ['EnrollingByInvitation']);
  assert.equal(detectTrialStatusIntent('EnrollingByInvitation trials in Turkey').enrollingByInvitation, true);
  assert.deepEqual(allowedTrialStatuses('Türkiye\'de davetle hasta alan DMD klinik denemeleri'), ENROLLING_BY_INVITATION_STATUSES);
  assert.deepEqual(allowedTrialStatuses('Essais cliniques DMD sur invitation en Turquie'), ENROLLING_BY_INVITATION_STATUSES);
  assert.deepEqual(allowedTrialStatuses('Klinische Duchenne-Studien nur auf Einladung in der Türkei'), ENROLLING_BY_INVITATION_STATUSES);

  assert.deepEqual(allowedTrialStatuses('DMD clinical trial centers accepting patients in Turkey'), ['Recruiting']);
  assert.deepEqual(allowedTrialStatuses('Türkiye\'de hasta kabul eden DMD klinik deneme merkezleri'), ['Recruiting']);
  assert.deepEqual(allowedTrialStatuses('DMD-Studienzentren, die Patienten in der Türkei aufnehmen'), ['Recruiting']);
  assert.deepEqual(allowedTrialStatuses('Centros de ensayos clínicos de DMD que aceptan pacientes en Turquía'), ['Recruiting']);

  assert.deepEqual(allowedTrialStatuses('Duchenne trials enrolling by invitation in Turkey'), ['EnrollingByInvitation']);
  assert.notDeepEqual(
    allowedTrialStatuses('recruiting Duchenne trials'),
    allowedTrialStatuses('enrolling by invitation Duchenne trials'),
  );
  assert.deepEqual(allowedTrialStatuses('active Duchenne clinical trials in Turkey'), ACTIVE_TRIAL_STATUSES);
  assert.ok(ACTIVE_TRIAL_STATUSES.includes('ActiveNotRecruiting'));
});

test('explicit sourceType keeps caller contract while country/status constraints still apply to trials', () => {
  const p = policyFor('recruiting Duchenne clinical trials in Turkey', 'article');
  assert.equal(p.sourceTypes, null);
  assert.equal(p.reason, 'explicit_source_type');
  assert.deepEqual(p.countries, ['TR']);
  assert.deepEqual(p.statuses, RECRUITING_TRIAL_STATUSES);

  const general = policyFor('Duchenne muscular dystrophy', 'dictionary');
  assert.equal(general.sourceTypes, null);
  assert.equal(general.countries, null);
  assert.equal(general.statuses, null);
});

test('trial vocabulary covers localized study/trial terms and verified country metadata helper', () => {
  assert.equal(hasExplicitTrialWords('klinik araştırmalar'), true);
  assert.equal(hasExplicitTrialWords('WVE-N531 ekzon 53 atlama çalışması'), true);
  assert.equal(hasExplicitTrialWords('外显子53跳跃试验'), true);
  assert.equal(hasExplicitTrialWords('Как работает исследование WVE-N531?'), true);
  assert.equal(hasExplicitTrialWords('كيف تعمل تجربة WVE-N531؟'), true);
  assert.equal(hasExplicitTrialWords('Duchenne patient story'), false);
  assert.deepEqual(docVerifiedCountries({ trial: { countries: ['TR', 'DE'] } }), ['TR', 'DE']);
  assert.deepEqual(docVerifiedCountries({}), []);
});
