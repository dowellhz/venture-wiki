"use strict";
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, fork } = require('node:child_process');
const os = require('node:os');
const { writeStdout, writeStderr } = require('../../shared/cli-output.js');
const PDFDocument = require('pdfkit');
const { PDFParse } = require('pdf-parse');
const { createPdfOcrWorkerFactory } = require('../../ingest/material/pdf-ocr-worker-process.js');
const { createPdfOcrExtractionService, createLanguageDirectory } = require('../../ingest/material/pdf-ocr-extraction-service.js');
const { createDocumentExtractionService } = require('../../ingest/material/document-extraction-service.js');
const { createMaterialArchive } = require('../../ingest/material/material-archive.js');
const { createEntryRegenerationSourceHydrationService } = require('../../ingest/regeneration/regeneration-source-hydration-service.js');
function parseChildArguments(args) {
  if (!args.length) return null;
  const [flag, root, phase] = args;
  const relative = root && path.relative(os.tmpdir(), root);
  if (args.length !== 3 || flag !== '--child' || !path.isAbsolute(root || '') ||
      !/^pdf-ocr-recovery-[a-zA-Z0-9]+$/.test(relative || '') ||
      !['before', 'after', 'after-page', 'abort-page', 'restore'].includes(phase)) throw new Error('Invalid isolated PDF recovery target');
  return { root, phase };
}
async function child(root, phase) {
  let archives = 0;
  const scenario = await fs.readFile(path.join(root, 'scenario'), 'utf8');
  const partialRecovery = ['after-page', 'abort-page'].includes(scenario);
  const controller = new AbortController();
  let recognizing = 0, terminated = 0, workerExited;
  const checkpointPath = path.join(root, 'checkpoint.json');
  const checkpointData = phase === 'restore' ? JSON.parse(await fs.readFile(checkpointPath)) : {};
  const archive = createMaterialArchive({ rootDir: path.join(root, 'archive'), fileSystem: { ...fs, rename: async (from, to) => {
    if (phase === 'before') process.kill(process.pid, 'SIGKILL');
    await fs.rename(from, to);
    if (phase === 'after') process.kill(process.pid, 'SIGKILL');
  } } });
  const original = archive.archiveMaterial;
  archive.archiveMaterial = async input => { archives++; return original(input); };
  const ocr = createPdfOcrExtractionService({ maxPages: 2,
    languageDirectoryFactory: async () => {
      const directory = await createLanguageDirectory();
      await fs.appendFile(path.join(root, 'owned-temporary-directories'), directory.path + '\n');
      return directory;
    }, createOcrWorker: async (langPath, { signal }) => {
    let workerPid;
    const createWorker = createPdfOcrWorkerFactory({ forkProcess: (...args) => {
      const child = fork(...args); workerPid = child.pid;
      workerExited = new Promise(resolve => child.once('close', resolve));
      return child;
    } });
    const worker = await createWorker(langPath, { signal, onProgress: event => {
      if (phase === 'abort-page' && recognizing === 2 && event.status === 'recognizing text') controller.abort();
    } });
    await fs.appendFile(path.join(root, "ocr-pids"), String(workerPid) + "\n");
    const terminate = worker.terminate.bind(worker);
    worker.terminate = async () => { terminated++; return terminate(); };
    const recognize = worker.recognize.bind(worker);
    worker.recognize = async (...args) => {
      recognizing++;
      await fs.appendFile(path.join(root, 'recognitions'), 'call\n');
      return recognize(...args);
    };
    return worker;
  } });
  const countedOcr = { extractPdf: async (...args) => {
    await fs.appendFile(path.join(root, 'ocr-calls'), 'call\n');
    return ocr.extractPdf(...args);
  } };
  const extraction = createDocumentExtractionService({ pythonPath: '/unused', doclingLoader: { load: async inputPath => {
    await fs.appendFile(path.join(root, 'owned-temporary-directories'), path.dirname(inputPath) + '\n');
    return { ok: false, error: 'Docling deliberately disabled in isolated fixture' };
  } }, pdfOcrExtractor: countedOcr });
  const service = createEntryRegenerationSourceHydrationService({ materialArchive: archive,
    documentExtractionService: { describeInput: extraction.describeInput, extractFile: async payload => { await fs.appendFile(path.join(root, 'extractions'), 'call\n'); return extraction.extractFile(payload); } },
    minParsedTextLength: 1, now: () => 'fixture', cleanText: text => String(text).trim(), normalizeWikiText: text => String(text).trim(),
    normalizeRegenerateSource: value => value, hasPendingUploadedFile: source => source.pendingExtraction,
    firstSourceUrl: () => '', summarizeSourceText: text => text, detectCompanyMismatch: () => '',
    enqueuePersistedJob: async () => { await fs.appendFile(path.join(root, 'queued'), 'call\n'); return { ok: true }; }
  });
  const source = { id: 's', title: 'report', pendingExtraction: true, uploadedFile: { name: 'report.pdf', stagedPath: path.join(root, 'input.pdf') } };
  const extractionRun = service.resolvePendingUploadedSources([source], { id: 'e', title: 'Acme' }, { jobId: 'task', checkpointData, signal: controller.signal,
    checkpoint: async value => {
      Object.assign(checkpointData, value);
      const temporary = checkpointPath + '.' + process.pid;
      await fs.writeFile(temporary, JSON.stringify(checkpointData));
      await fs.rename(temporary, checkpointPath);
      if (phase === 'after-page' && Object.values(value).some(stage => stage.completedStages?.includes('page_1'))) process.kill(process.pid, 'SIGKILL');
      return { ok: true };
    } });
  if (phase === 'abort-page') {
    await assert.rejects(extractionRun, error => {
      assert.equal(error.name, 'AbortError'); assert.equal(error.partialExtraction.pages.length, 1); return true;
    });
    await workerExited;
    assert.equal(terminated, 1); assert.equal(archives, 0);
    assert.equal(source.verified, undefined); assert.equal(source.pendingExtraction, true);
    writeStdout('active recognition cancelled; actual OCR process exited; first page retained');
    return;
  }
  await extractionRun;
  assert.match(source.extractionEngine, /tesseract/);
  assert.match(source.parsedText, /Acme/i);
  assert.equal(archives, partialRecovery ? 1 : 0); assert.equal(source.pendingExtraction, false); assert.equal(source.archiveError, undefined);
  assert.equal((await archive.verifyArchive(source)).ok, true);
  assert.equal(await fs.readFile(path.join(root, 'extractions'), 'utf8'), 'call\n'.repeat(partialRecovery ? 2 : 1));
  assert.equal(await fs.readFile(path.join(root, 'queued'), 'utf8'), 'call\n');
  assert.equal(await fs.readFile(path.join(root, 'ocr-calls'), 'utf8'), 'call\n'.repeat(partialRecovery ? 2 : 1));
  assert.equal(await fs.readFile(path.join(root, 'recognitions'), 'utf8'), 'call\n'.repeat(scenario === 'abort-page' ? 3 : 2));
  writeStdout('restored; completed page recognition reused');
}
function run(root, phase) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [__filename, '--child', root, phase], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; p.stdout.on('data', chunk => output += chunk); p.stderr.on('data', chunk => output += chunk);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; p.kill('SIGKILL'); }, 60000);
    p.on('error', error => { clearTimeout(timer); reject(error); });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('child timeout ' + output));
      else resolve({ code, signal, output });
    });
  });
}
async function pdfBytes(draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 }); const parts = [];
    doc.on('data', part => parts.push(part)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject);
    draw(doc); doc.end();
  });
}
async function createImagePdf(filename) {
  const body = 'Acme Capital researches enterprise software and industrial automation. The company develops reliable tools for global customers. This isolated report verifies document recovery without external services. ';
  const textPdf = await pdfBytes(doc => doc.fontSize(14).text(body.repeat(4)));
  const parser = new PDFParse({ data: textPdf });
  try {
    const rendered = await parser.getScreenshot({ partial: [1], scale: 2, imageBuffer: true, imageDataUrl: false });
    const raster = Buffer.from(rendered.pages[0].data);
    const imagePdf = await pdfBytes(doc => {
      doc.image(raster, 0, 0, { width: 595, height: 842 });
      doc.addPage().image(raster, 0, 0, { width: 595, height: 842 });
    });
    const imageParser = new PDFParse({ data: imagePdf });
    try {
      const textLayer = await imageParser.getText();
      assert.doesNotMatch(textLayer.text, /Acme|Capital|enterprise/i);
      assert.equal((await imageParser.getInfo()).total, 2);
    } finally { await imageParser.destroy(); }
    await fs.writeFile(filename, imagePdf);
  } finally { await parser.destroy(); }
}
async function assertOcrProcessesExited(root) {
  const pids = (await fs.readFile(path.join(root, 'ocr-pids'), 'utf8')).trim().split('\n').map(Number);
  for (const pid of pids) {
    assert(Number.isSafeInteger(pid) && pid > 1);
    const deadline = Date.now() + 5000;
    for (;;) {
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') break; throw error; }
      assert(Date.now() < deadline, `OCR child ${pid} survived owner exit`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
}
async function main() {
  const target = parseChildArguments(process.argv.slice(2));
  if (target) return child(target.root, target.phase);
  for (const phase of ['before', 'after', 'after-page', 'abort-page']) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-ocr-recovery-'));
    try {
      await fs.writeFile(path.join(root, 'scenario'), phase);
      await createImagePdf(path.join(root, 'input.pdf'));
      const killed = await run(root, phase);
      if (phase === 'abort-page') assert.equal(killed.code, 0, killed.output);
      else assert.equal(killed.signal, 'SIGKILL', killed.output);
      await assertOcrProcessesExited(root);
      const checkpoint = JSON.parse(await fs.readFile(path.join(root, 'checkpoint.json')));
      if (['after-page', 'abort-page'].includes(phase)) {
        const stage = Object.values(checkpoint).find(value => value.completedStages?.includes('page_1'));
        assert(stage); assert.equal(stage.completedStages.includes('page_2'), false);
      } else {
        assert(checkpoint.ingestMaterials["regeneration-archive:e:s"].archivePrepared);
        assert.equal(checkpoint.ingestMaterials["regeneration-archive:e:s"].archiveReceipt, undefined);
      }
      const restored = [await run(root, 'restore')];
      for (const result of restored) assert.equal(result.code, 0, result.output);
      await assertOcrProcessesExited(root);
      const receipt = JSON.parse(await fs.readFile(path.join(root, 'checkpoint.json'))).ingestMaterials["regeneration-archive:e:s"].archiveReceipt;
      const siblings = await fs.readdir(path.dirname(receipt.source.archivePath)); assert.deepEqual(siblings, [path.basename(receipt.source.archivePath)]);
      writeStdout('PASS ' + phase + '; real raster PDF; completed pages reused; queue once');
    } finally {
      const owned = await fs.readFile(path.join(root, 'owned-temporary-directories'), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return ''; throw error;
      });
      for (const directory of new Set(owned.split('\n').filter(Boolean))) {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
        assert.match(path.basename(directory), /^enterprise-wiki-(extract|tesseract)-[a-zA-Z0-9]+$/);
        await fs.rm(directory, { recursive: true, force: true });
      }
      await fs.rm(root, { recursive: true, force: true });
    }
  }
}
if (require.main === module) main().catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { parseChildArguments };
