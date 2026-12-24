import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";

const MODULE_RE = /^\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息)(?:[:：]\s*(.*))?$/;

function createCompanyIntroEditor({ element, value = "", onUpdate = () => {} }) {
  return createRichTextEditor({ element, value, onUpdate, structuredCompanyIntro: true });
}

function createRichTextEditor({ element, value = "", onUpdate = () => {}, structuredCompanyIntro = false }) {
  if (!element) return null;
  element.innerHTML = `
    <div class="company-intro-toolbar" aria-label="公司介绍编辑工具栏">
      <button type="button" data-editor-command="undo" title="撤销">↶</button>
      <button type="button" data-editor-command="redo" title="重做">↷</button>
      <span class="company-intro-toolbar-separator"></span>
      <button type="button" data-editor-command="heading" title="标题">H</button>
      <button type="button" data-editor-command="bulletList" title="项目符号">•</button>
      <button type="button" data-editor-command="orderedList" title="编号列表">1.</button>
      <button type="button" data-editor-command="blockquote" title="引用">❝</button>
      <span class="company-intro-toolbar-separator"></span>
      <button type="button" data-editor-command="bold" title="加粗"><strong>B</strong></button>
      <button type="button" data-editor-command="italic" title="斜体"><em>I</em></button>
      <button type="button" data-editor-command="strike" title="删除线"><s>S</s></button>
      <button type="button" data-editor-command="code" title="行内代码">&lt;/&gt;</button>
      <span class="company-intro-toolbar-separator"></span>
      <button type="button" data-editor-command="clear" title="清除格式">Tx</button>
    </div>
    <div class="company-intro-editor-body"></div>
  `;
  const editorElement = element.querySelector(".company-intro-editor-body");
  const editor = new Editor({
    element: editorElement,
    extensions: [
      StarterKit.configure({
        heading: { levels: [3, 4] }
      }),
      Placeholder.configure({
        placeholder: "按模块编辑公司介绍..."
      })
    ],
    content: structuredCompanyIntro ? textToHtml(value) : plainTextToHtml(value),
    editorProps: {
      attributes: {
        class: "tiptap-company-intro"
      }
    },
      onUpdate: ({ editor }) => {
        onUpdate(htmlToText(editor.getHTML(), { structuredCompanyIntro }));
      updateToolbarState(element, editor);
    },
    onSelectionUpdate: ({ editor }) => {
      updateToolbarState(element, editor);
    },
    onCreate: ({ editor }) => {
      updateToolbarState(element, editor);
    }
  });
  bindToolbar(element, editor);

  return {
    editor,
      getText: () => htmlToText(editor.getHTML(), { structuredCompanyIntro }),
    setText: (nextValue) => editor.commands.setContent(structuredCompanyIntro ? textToHtml(nextValue || "") : plainTextToHtml(nextValue || ""), false),
    destroy: () => editor.destroy()
  };
}

function bindToolbar(root, editor) {
  root.querySelectorAll("[data-editor-command]").forEach((button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      runToolbarCommand(editor, button.dataset.editorCommand);
      updateToolbarState(root, editor);
    });
  });
}

function runToolbarCommand(editor, command) {
  const chain = editor.chain().focus();
  const commands = {
    undo: () => editor.chain().focus().undo().run(),
    redo: () => editor.chain().focus().redo().run(),
    heading: () => chain.toggleHeading({ level: 3 }).run(),
    bulletList: () => chain.toggleBulletList().run(),
    orderedList: () => chain.toggleOrderedList().run(),
    blockquote: () => chain.toggleBlockquote().run(),
    bold: () => chain.toggleBold().run(),
    italic: () => chain.toggleItalic().run(),
    strike: () => chain.toggleStrike().run(),
    code: () => chain.toggleCode().run(),
    clear: () => chain.unsetAllMarks().clearNodes().run()
  };
  commands[command]?.();
}

function updateToolbarState(root, editor) {
  const activeChecks = {
    heading: () => editor.isActive("heading", { level: 3 }),
    bulletList: () => editor.isActive("bulletList"),
    orderedList: () => editor.isActive("orderedList"),
    blockquote: () => editor.isActive("blockquote"),
    bold: () => editor.isActive("bold"),
    italic: () => editor.isActive("italic"),
    strike: () => editor.isActive("strike"),
    code: () => editor.isActive("code")
  };
  root.querySelectorAll("[data-editor-command]").forEach((button) => {
    const isActive = activeChecks[button.dataset.editorCommand]?.() || false;
    button.classList.toggle("active", isActive);
  });
}

function textToHtml(text) {
  const blocks = parseCompanyIntroText(text);
  if (!blocks.length) {
    return String(text || "")
      .split(/\n{2,}/)
      .map((block) => `<p>${escapeHtml(block.trim())}</p>`)
      .join("");
  }
  return blocks.map((block) => {
    const body = block.lines.length
      ? block.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")
      : "<p></p>";
    return `<h3>${escapeHtml(displayCompanyIntroHeading(block.heading))}</h3>${body}`;
  }).join("");
}

function plainTextToHtml(text) {
  const lines = String(text || "").split(/\n+/).map((line) => line.trim());
  const html = lines
    .map((line) => line ? `<p>${escapeHtml(line)}</p>` : "")
    .filter(Boolean)
    .join("");
  return html || "<p></p>";
}

function parseCompanyIntroText(text) {
  const headings = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息";
  const lines = String(text || "")
    .replace(new RegExp(`([。！？!?；;）)])(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "$1\n")
    .replace(new RegExp(`\\s+(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "\n")
    .replace(/^(一句话简介[:：])/m, "1. 一句话简介\n$1")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(MODULE_RE);
    if (match) {
      if (current) blocks.push(current);
      current = { heading: `${Number(line.match(/^(\d{1,2})/)?.[1] || blocks.length + 1)}. ${match[1]}`, lines: [] };
      if (match[2]) current.lines.push(match[2].trim());
      continue;
    }
    const plainHeading = line.match(/^(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息)(?:[:：]\s*(.*))?$/);
    if (plainHeading) {
      if (current) blocks.push(current);
      current = { heading: `${companyIntroModuleIndex(plainHeading[1])}. ${plainHeading[1]}`, lines: [] };
      if (plainHeading[2]) current.lines.push(plainHeading[2].trim());
      continue;
    }
    if (!current) {
      current = { heading: "1. 一句话简介", lines: [] };
    }
    current.lines.push(line);
  }
  if (current) blocks.push(current);
  return blocks;
}

function displayCompanyIntroHeading(heading) {
  return String(heading || "").replace(/^\d{1,2}\.\s*/, "").trim();
}

function companyIntroModuleIndex(title) {
  const modules = ["一句话简介", "公司基本信息", "创始团队", "公司定位", "产品与服务", "技术与能力", "商业模式", "市场与行业", "客户与案例", "经营进展", "融资与股东"];
  if (title === "融资信息") return 11;
  const index = modules.indexOf(title);
  return index === -1 ? 1 : index + 1;
}

function htmlToText(html, options = {}) {
  const template = document.createElement("template");
  template.innerHTML = html || "";
  const lines = [];
  let currentHeading = "";
  template.content.childNodes.forEach((node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toLowerCase();
    const text = normalizeText(node.textContent || "");
    if (!text) return;
    if (/^h[1-6]$/.test(tag)) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      currentHeading = options.structuredCompanyIntro ? normalizeCompanyIntroHeadingForStorage(text) : text;
      lines.push(currentHeading);
      return;
    }
    if (!currentHeading && lines.length && lines[lines.length - 1] !== "") lines.push("");
    lines.push(text);
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeCompanyIntroHeadingForStorage(text) {
  const value = displayCompanyIntroHeading(text);
  const index = companyIntroModuleIndex(value);
  return `${index}. ${value}`;
}

function normalizeText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

window.WikiTiptapCompanyIntro = {
  createCompanyIntroEditor,
  createRichTextEditor,
  textToHtml,
  plainTextToHtml,
  htmlToText,
  parseCompanyIntroText
};
