import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const origin = 'https://africa-business-atlas.guoshun258.chatgpt.site';
const root = fileURLToPath(new URL('../', import.meta.url));
const publicDir = path.join(root, 'public');
const assets = {
  'app.js': ['javascript', 'window.ATLAS_STATIC'],
  'styles.css': ['text/css', '.static-edition'],
  'atlas-visual.css': ['text/css', '.enterprise-card'],
  'featured-enterprises.js': ['javascript', 'window.ATLAS_FEATURED_ENTERPRISES'],
  'world.js': ['javascript', 'window.ATLAS_WORLD'],
  'd3.min.js': ['javascript', 'd3js.org'],
  'topojson.min.js': ['javascript', 'topojson'],
  'favicon.svg': ['image/svg+xml', '<svg'],
  'THIRD-PARTY-NOTICES.txt': ['text/plain', 'D3']
};

async function download(relative, type, limit) {
  const response = await fetch(new URL(relative, origin), {
    headers: { Accept: type === 'application/json' ? type : '*/*' },
    redirect: 'error',
    signal: AbortSignal.timeout(120_000)
  });
  assert.equal(response.status, 200, relative + ' HTTP ' + response.status);
  assert.ok(response.headers.get('content-type')?.includes(type), 'Unexpected MIME type: ' + relative);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    assert.ok(bytes <= limit, 'Download too large: ' + relative);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function publicJson(key, value) {
  if (key.startsWith('_') || /^(?:authorization|password|cookie|secrets?|tokens?|apiKey|privateKey|accessToken|refreshToken|serviceToken|session|headers|researchRunId)$/i.test(key)) return undefined;
  return value;
}

function projectSnapshot(source) {
  const keys = ['registryDate', 'currencyDate', 'industryCategories', 'resourceBusinessTerms', 'countryResearch', 'countries', 'sources', 'companies', 'resources', 'markets', 'salaries', 'fx', 'marketFx'];
  const data = Object.fromEntries(keys.map(key => [key, source[key]]));
  assert.ok(Array.isArray(source.riskMetadata?.sheets), 'Missing public-sheet metadata');
  const { fileName, date, originalNotice, note } = source.riskMetadata;
  const sheets = source.riskMetadata.sheets.filter(sheet => sheet.public === true).map(({ name, count }) => ({ name, count, public: true }));
  data.riskMetadata = { fileName, date, originalNotice, note, sheets };
  const publicSheets = new Set(sheets.map(sheet => sheet.name));
  data.risks = source.risks.filter(row => publicSheets.has(row.sheet));
  data.bankSources = source.bankSources.map(({ name, countries, homepage, sourceId, manualOnly, researchNote }) => ({ name, countries, homepage, sourceId, manualOnly, researchNote }));
  // Currency pages need the last collection outcome per source.
  // Project only the status fields already displayed on the public site.
  data.fxJobs = (source.fxJobs || [])
    .filter(job => typeof job.bank === 'string' && typeof job.startedAt === 'string'
      && ['成功', '失败'].includes(job.status))
    .map(({ bank, startedAt, status }) => ({ bank, startedAt, status }));
  return data;
}

function validate(data) {
  for (const key of ['countries', 'companies', 'resources', 'markets', 'salaries', 'risks', 'fx', 'marketFx', 'industryCategories', 'bankSources', 'resourceBusinessTerms', 'countryResearch']) {
    assert.ok(Array.isArray(data[key]) && data[key].length > 0, 'Missing collection: ' + key);
  }
  for (const key of ['countries', 'companies', 'resources', 'markets', 'salaries', 'risks', 'fx', 'marketFx']) {
    const ids = data[key].map(row => row.id);
    assert.ok(ids.every(id => typeof id === 'string' && id.length > 0), 'Missing ID: ' + key);
    assert.equal(new Set(ids).size, ids.length, 'Duplicate ID: ' + key);
  }
  assert.equal(data.countries.length, 54, 'Incomplete country index');
  const countryIds = new Set(data.countries.map(country => country.id));
  for (const country of data.countries) {
    assert.ok(/^[A-Z]{3}$/.test(country.id) && country.name && country.currencies?.length, 'Invalid country record');
  }
  for (const company of data.companies) {
    assert.ok(company.name && Array.isArray(company.countries) && company.countries.length && company.countries.every(id => countryIds.has(id)), 'Invalid company ' + company.id);
  }
  assert.ok(data.companies.length >= 5000, 'Unexpected regression in directory coverage');
  assert.ok(data.sources && Object.keys(data.sources).length > 0, 'Missing sources');
  for (const source of Object.values(data.sources)) {
    assert.ok(['https:', 'http:'].includes(new URL(source.url).protocol), 'Invalid source URL');
  }
  for (const quote of [...data.fx, ...data.marketFx]) {
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(quote.date) && quote.base && quote.quote && quote.source, 'Invalid quote date or pair');
    const amounts = [quote.buy, quote.sell, quote.rate].filter(value => value != null);
    assert.ok(amounts.length && amounts.every(value => Number.isFinite(value) && value >= 0), 'Invalid quote amount');
  }
}

const hash = content => createHash('sha256').update(content).digest('hex');
const data = projectSnapshot(JSON.parse(await download('/api/bootstrap', 'application/json', 100_000_000)));
validate(data);
const fetchedAt = new Date().toISOString();
const retrieved = new Date(fetchedAt).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
const payload = JSON.stringify(data, publicJson);
const dataFile = 'window.ATLAS_STATIC=true;window.ATLAS_DATA=' + payload + ';\n';
const downloaded = await Promise.all(Object.entries(assets).map(async ([name, [type, marker]]) => {
  const content = await download('/assets/' + name, type, 5_000_000);
  assert.ok(content.includes(marker), 'Unrecognized asset: ' + name);
  assert.ok(!/\/cdn-cgi\/challenge-platform|window\.__CF\$cv\$params/.test(content), 'Challenge script in ' + name);
  if (name.endsWith('.js')) new Script(content, { filename: name });
  if (name.endsWith('.css')) assert.ok(!/@import\s|url\(\s*["']?https?:/i.test(content), 'External stylesheet dependency');
  if (name.endsWith('.svg')) assert.ok(!/<(?:script|foreignObject)\b|\son\w+=/i.test(content), 'Unsafe icon content');
  return [name, content];
}));
const template = await fs.readFile(new URL('./index.template.html', import.meta.url), 'utf8');
const nameWithHash = name => name.replace(/(\.[^.]+)$/, '.' + hash(assetFiles.get(name)).slice(0, 16) + '$1');
const assetFiles = new Map([...downloaded, ['data.js', dataFile]]);
let html = template.replace('{{UTC}}', fetchedAt).replace('{{CST}}', retrieved);
html = html.replace(/(?:src|href)="assets\/([^"]+)"/g, (attribute, name) => {
  assert.ok(assetFiles.has(name), 'Unapproved asset: ' + name);
  return attribute.replace(name, nameWithHash(name));
});
assert.ok(!html.includes('cdn-cgi') && !html.includes('admin.js') && !html.includes('{{'), 'Unexpected page markup');
const summary = {
  fetchedAt,
  companies: data.companies.length,
  countries: data.countries.length,
  fx: data.fx.length,
  latestOfficialQuote: data.fx.reduce((latest, row) =>
    row.date <= fetchedAt.slice(0, 10) && row.date > latest ? row.date : latest, ''),
  latestSourceDate: data.fx.reduce((latest, row) => row.date > latest ? row.date : latest, ''),
  marketFx: data.marketFx.length,
  dataSha256: hash(payload)
};

// Actions builds in a clean checkout and deploys the artifact only on success.
// Keep original third-party notices with the publicly distributed assets.
await fs.mkdir(path.join(publicDir, 'assets'), { recursive: true });
for (const [name, content] of assetFiles) {
  const filename = name.endsWith('.txt') ? name : nameWithHash(name);
  await fs.writeFile(path.join(publicDir, 'assets', filename), content);
}
await fs.writeFile(path.join(publicDir, 'snapshot.json'), JSON.stringify(summary, null, 2) + '\n');
await fs.writeFile(path.join(publicDir, 'index.html.tmp'), html);
await fs.rename(path.join(publicDir, 'index.html.tmp'), path.join(publicDir, 'index.html'));
console.log(JSON.stringify(summary, null, 2));
