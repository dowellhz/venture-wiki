const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { resolvePythonExecutable } = require("../shared/python-executable-resolver.js");
const { executeChildProcess } = require("../shared/child-process-executor.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
const { Result } = require("../shared/result.js");

function createDoclingLoader({
  pythonPath = "",
  timeoutMs = Number(getRuntimeEnvValue("DOCLING_TIMEOUT_MS") || 180000),
  executeFile = executeChildProcess,
  resolvePython = resolvePythonExecutable
} = {}) {
  async function load(filePath, options = {}) {
    throwIfAborted(options.signal);
    const resolvedPythonPath = resolvePython({
      configuredPaths: [
        pythonPath,
        getRuntimeEnvValue("DOCLING_PYTHON"),
        getRuntimeEnvValue("PYTHON_BIN"),
        getRuntimeEnvValue("PYTHON")
      ]
    });
    const assetsDir = options.assetsDir || "";
    const requestTimeoutMs = Math.max(1000, Number(options.timeoutMs || timeoutMs));
    const generatePictureImages = options.generatePictureImages !== false;
    const forceFullPageOcr = options.forceFullPageOcr === true;
    const pageRange = normalizePageRange(options.pageRange);
    try {
      const { stdout } = await executeFile(resolvedPythonPath, [
        "-c",
        [
          "import json",
          "from docling.datamodel.base_models import InputFormat",
          "from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions",
          "from docling.document_converter import DocumentConverter, PdfFormatOption",
          "from docling_core.types.doc import ImageRefMode",
          "from pathlib import Path",
          "import sys",
          "input_path = Path(sys.argv[1])",
          "assets_dir = Path(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2] else None",
          "generate_picture_images = len(sys.argv) > 3 and sys.argv[3] == '1'",
          "force_full_page_ocr = len(sys.argv) > 4 and sys.argv[4] == '1'",
          "page_start = int(sys.argv[5]) if len(sys.argv) > 5 and sys.argv[5] else None",
          "page_end = int(sys.argv[6]) if len(sys.argv) > 6 and sys.argv[6] else None",
          "pdf_options = PdfPipelineOptions()",
          "pdf_options.generate_picture_images = generate_picture_images",
          "pdf_options.images_scale = 2",
          "if force_full_page_ocr:",
          "    pdf_options.ocr_options = RapidOcrOptions(force_full_page_ocr=True)",
          "converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=pdf_options)})",
          "convert_options = {'page_range': (page_start, page_end)} if page_start and page_end else {}",
          "result = converter.convert(input_path, **convert_options)",
          "if assets_dir:",
          "    output_path = assets_dir.parent / 'docling-output.md'",
          "    output_path.parent.mkdir(parents=True, exist_ok=True)",
          "    result.document.save_as_markdown(output_path, artifacts_dir=assets_dir, image_mode=ImageRefMode.REFERENCED)",
          "    markdown = output_path.read_text(encoding='utf-8')",
          "else:",
          "    markdown = result.document.export_to_markdown(image_mode=ImageRefMode.REFERENCED)",
          "page_chunks = {}",
          "for item, level in result.document.iterate_items():",
          "    prov = (getattr(item, 'prov', None) or [])",
          "    page = getattr(prov[0], 'page_no', None) if prov else None",
          "    if not page:",
          "        continue",
          "    content = str(getattr(item, 'text', '') or '').strip()",
          "    if not content and hasattr(item, 'export_to_markdown'):",
          "        try:",
          "            content = str(item.export_to_markdown(doc=result.document) or '').strip()",
          "        except TypeError:",
          "            try:",
          "                content = str(item.export_to_markdown() or '').strip()",
          "            except Exception:",
          "                content = ''",
          "        except Exception:",
          "            content = ''",
          "    if content:",
          "        page_chunks.setdefault(int(page), []).append(content)",
          "pages = [{'page': page, 'text': '\\n\\n'.join(chunks)} for page, chunks in sorted(page_chunks.items())]",
          "figures = []",
          "for index, picture in enumerate(getattr(result.document, 'pictures', []) or []):",
          "    prov = (getattr(picture, 'prov', None) or [])",
          "    page = getattr(prov[0], 'page_no', None) if prov else None",
          "    caption = ''",
          "    try:",
          "        caption = picture.caption_text(result.document)",
          "    except Exception:",
          "        caption = ''",
          "    image = getattr(picture, 'image', None)",
          "    uri = str(getattr(image, 'uri', '') or '')",
          "    self_ref = str(getattr(picture, 'self_ref', '') or '')",
          "    figures.append({'index': index, 'page': page, 'caption': caption or '', 'uri': uri, 'selfRef': self_ref})",
          "print(json.dumps({'markdown': markdown, 'figures': figures, 'pages': pages}, ensure_ascii=False))"
        ].join("\n"),
        filePath,
        assetsDir,
        generatePictureImages ? "1" : "0",
        forceFullPageOcr ? "1" : "0",
        pageRange ? String(pageRange[0]) : "",
        pageRange ? String(pageRange[1]) : ""
      ], {
        timeout: requestTimeoutMs,
        signal: options.signal,
        killSignal: "SIGKILL",
        maxBuffer: 50 * 1024 * 1024
      });

      throwIfAborted(options.signal);
      const parsed = JSON.parse(String(stdout || "{}"));
      const markdown = String(parsed.markdown || "").trim();
      if (!markdown) throw new Error("Docling 未输出 Markdown 内容");
      return Result.ok({
        engine: "docling",
        markdown,
        text: markdown,
        pages: Array.isArray(parsed.pages) ? parsed.pages : [],
        figures: Array.isArray(parsed.figures) ? parsed.figures : []
      });
    } catch (error) {
      if (options.signal?.aborted || error.name === "AbortError") throw error;
      return Result.fail(`Docling 解析失败：${error.message}`);
    }
  }

  return { load };
}

function normalizePageRange(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const start = Math.max(1, Math.floor(Number(value[0]) || 0));
  const end = Math.max(start, Math.floor(Number(value[1]) || 0));
  return start && end ? [start, end] : null;
}

module.exports = { createDoclingLoader };
