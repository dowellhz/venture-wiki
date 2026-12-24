(function initWikiIngestEventsController(global) {
  function create(deps = {}) {
    const {
      documentRef = global.document,
      DataTransferRef = global.DataTransfer
    } = deps;

    function bindUploadDropEvents(rootDocument = documentRef) {
      const dropZones = collectUploadDropZones(rootDocument);
      if (!dropZones.length) return;
      const stopFileNavigation = (event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
      };
      rootDocument.addEventListener("dragover", stopFileNavigation);
      rootDocument.addEventListener("drop", stopFileNavigation);
      dropZones.forEach((zone) => {
        const fileInput = zone.querySelector('input[type="file"]');
        if (fileInput) {
          fileInput.addEventListener("change", () => updateUploadDropSummary(zone, Array.from(fileInput.files || [])));
          updateUploadDropSummary(zone, Array.from(fileInput.files || []));
        }
        zone.addEventListener("dragenter", (event) => {
          if (!hasDraggedFiles(event)) return;
          event.preventDefault();
          zone.classList.add("is-dragover");
        });
        zone.addEventListener("dragover", (event) => {
          if (!hasDraggedFiles(event)) return;
          event.preventDefault();
          zone.classList.add("is-dragover");
        });
        zone.addEventListener("dragleave", (event) => {
          if (!zone.contains(event.relatedTarget)) zone.classList.remove("is-dragover");
        });
        zone.addEventListener("drop", (event) => {
          if (!hasDraggedFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          zone.classList.remove("is-dragover");
          const input = zone.querySelector('input[type="file"]');
          const files = Array.from(event.dataTransfer?.files || []);
          if (!input || !files.length) return;
          setFileInputFiles(input, files);
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
      });
    }

    function bindIngestTextareaLimits(rootDocument = documentRef) {
      rootDocument.querySelectorAll(".ingest-textarea-field").forEach((field) => {
        const textarea = field.querySelector("textarea");
        const limit = field.querySelector(".ingest-textarea-limit");
        if (!textarea || !limit) return;
        const max = Number(textarea.getAttribute("maxlength")) || 5000;
        const update = () => {
          limit.textContent = `${textarea.value.length} / ${max}`;
        };
        update();
        textarea.addEventListener("input", update);
      });
    }

    function updateUploadDropSummary(zone, files) {
      const box = zone.querySelector(".ingest-upload-box");
      if (!box) return;
      const title = box.querySelector("span");
      const hint = box.querySelector("em");
      const detail = box.querySelector("small");
      if (!box.dataset.defaultTitleHtml && title) box.dataset.defaultTitleHtml = title.innerHTML || "";
      if (!box.dataset.defaultHint && hint) box.dataset.defaultHint = hint.textContent || "";
      if (!box.dataset.defaultDetail && detail) box.dataset.defaultDetail = detail.textContent || "";
      if (!files.length) {
        zone.classList.remove("has-files");
        if (title) title.innerHTML = box.dataset.defaultTitleHtml || "点击选择文件";
        if (hint) hint.textContent = box.dataset.defaultHint || "或拖拽文件到此处上传";
        if (detail) detail.textContent = box.dataset.defaultDetail || "";
        return;
      }
      zone.classList.add("has-files");
      const names = files.map((file) => file.name).filter(Boolean);
      const visibleNames = names.slice(0, 2).join("、");
      const extra = names.length > 2 ? ` 等 ${names.length} 个文件` : "";
      if (title) title.textContent = names.length === 1 ? "已选择 1 个文件" : `已选择 ${names.length} 个文件`;
      if (hint) hint.textContent = `${visibleNames}${extra}`;
      if (detail) detail.textContent = "文件已加入待上传列表，提交表单开始解析";
    }

    function collectUploadDropZones(rootDocument = documentRef) {
      const zones = new Set(Array.from(rootDocument.querySelectorAll(".ingest-upload-drop")));
      ["#companyFileInput", "#personFileInput"].forEach((selector) => {
        const input = rootDocument.querySelector(selector);
        const zone = input?.closest?.("label") || input?.parentElement;
        if (zone) zones.add(zone);
      });
      return Array.from(zones);
    }

    function hasDraggedFiles(event) {
      const types = Array.from(event?.dataTransfer?.types || []);
      return types.includes("Files") || (event?.dataTransfer?.files?.length || 0) > 0;
    }

    function setFileInputFiles(input, files) {
      if (typeof DataTransferRef === "function") {
        const transfer = new DataTransferRef();
        files.forEach((file) => transfer.items.add(file));
        input.files = transfer.files;
        return;
      }
      input.files = files;
    }

    return {
      bindUploadDropEvents,
      bindIngestTextareaLimits,
      updateUploadDropSummary,
      collectUploadDropZones,
      hasDraggedFiles,
      setFileInputFiles
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestEventsController = api;
})(typeof window !== "undefined" ? window : globalThis);
