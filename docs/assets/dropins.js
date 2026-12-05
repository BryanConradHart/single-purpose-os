// Shared engine for the Quadlet drop-in generator pages.
// Each page defines a SPEC (unit, image, env file, scenarios) and calls buildPage.
(() => {
  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (name === "class") node.className = value;
      else if (name === "text") node.textContent = value;
      else if (name === "html") node.innerHTML = value;
      else node.setAttribute(name, value);
    }
    for (const child of [].concat(children)) node.appendChild(child);
    return node;
  };

  const randomHex = (bytes) =>
    Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
  window.randomHex = randomHex;

  // Minimal store-only ZIP writer: the generated bundle is a handful of small
  // text files, so compression would only add a dependency.
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();

  const crc32 = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const makeZip = (files) => {
    const encoder = new TextEncoder();
    const dosDate = 0x21; // 1980-01-01, the DOS epoch
    const parts = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
      const mode = file.mode || 0o100644;
      const name = encoder.encode(file.name);
      const data = encoder.encode(file.content);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);                    // version needed
      local.setUint16(6, 0x0800, true);                // UTF-8 names
      local.setUint16(8, 0, true);                     // stored
      local.setUint16(10, 0, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      parts.push(local.buffer, name, data);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 0x031e, true);               // made by Unix
      record.setUint16(6, 20, true);
      record.setUint16(8, 0x0800, true);
      record.setUint16(10, 0, true);
      record.setUint16(12, 0, true);
      record.setUint16(14, dosDate, true);
      record.setUint32(16, crc, true);
      record.setUint32(20, data.length, true);
      record.setUint32(24, data.length, true);
      record.setUint16(28, name.length, true);
      record.setUint32(38, ((mode & 0o7777) << 16) >>> 0, true);
      record.setUint32(42, offset, true);
      central.push(record.buffer, name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  };


  const spec = window.DROPIN_SPEC;
  let repeatUid = 0;
  const form = document.querySelector("#scenario-form");
  const cards = document.querySelector("#scenarios");
  const result = document.querySelector("#result");
  const scriptBlock = document.querySelector("#script-block");
  const quickBlock = document.querySelector("#quick-block");
  const downloadZip = document.querySelector("#download-zip");
  const sections = {
    dropin: document.querySelector("#sec-dropin"),
    volume: document.querySelector("#sec-volume"),
    env: document.querySelector("#sec-env"),
    other: document.querySelector("#sec-other"),
  };
  if (spec && !spec.bundleName) spec.bundleName = "dropin-files.zip";
  const scenarioState = new Map();

  const fieldInput = (scenario, field, groupInputs) => {
    const id = `${scenario.id}-${field.key}`;
    if (field.create) {
      // Spec-provided custom widget: { wrap, input?, getValue?, errorEl? }.
      return field.create({ scenario, field, el, refresh, randomHex });
    }
    if (field.showIf) {
      const holder = el("div");
      holder.dataset.holder = "1";
      const inner = fieldInput(scenario, { ...field, showIf: undefined }, groupInputs);
      holder.appendChild(inner.wrap);
      return { wrap: holder, input: inner.input, getValue: inner.getValue, errorEl: inner.errorEl };
    }
    const label = el("label", { for: id, text: field.label });
    let input;
    if (field.type === "select") {
      input = el("select", { id, name: id });
      for (const option of field.options) {
        input.appendChild(el("option", { value: option.value, text: option.label }));
      }
    } else if (field.type === "check") {
      const wrap = el("label", { class: "toggle-control" });
      input = el("input", { id, name: id, type: "checkbox", role: "switch" });
      wrap.appendChild(input);
      wrap.appendChild(el("span", { text: field.label }));
      if (field.hint) wrap.appendChild(el("span", { class: "hint", text: field.hint }));
      input.addEventListener("change", refresh);
      return { wrap, input };
    } else if (field.type === "textarea") {
      input = el("textarea", {
        id,
        name: id,
        autocomplete: "off",
        spellcheck: "false",
        placeholder: field.placeholder || "",
      });
      if (field.value) input.value = field.value;
    } else if (field.type === "files") {
      input = el("input", { id, name: id, type: "file", accept: field.accept || "" });
      input.multiple = true;
      const status = el("p", { class: "hint", text: field.emptyHint || "No files chosen." });
      input.dataset.filesContents = "";
      input.addEventListener("change", async () => {
        const names = [...input.files].map((f) => f.name);
        const contents = [];
        for (const file of input.files) {
          contents.push((await file.text()).trim());
        }
        input.dataset.filesContents = contents.filter(Boolean).join("\n");
        status.textContent = contents.length
          ? `${names.length} file${names.length === 1 ? "" : "s"} read: ${names.join(", ")}`
          : (field.emptyHint || "No files chosen.");
        refresh();
      });
      const wrap = el("div", {}, [label, input, status]);
      const errorEl = el("p", { class: "field-error", hidden: "" });
      wrap.appendChild(errorEl);
      return { wrap, input, getValue: () => input.dataset.filesContents, errorEl };
    } else {
      input = el("input", {
        id,
        name: id,
        type: field.type === "secret" ? "password" : field.type || "text",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: field.placeholder || "",
      });
      if (field.value) input.value = field.value;
      if (field.min) input.setAttribute("min", field.min);
      if (field.max) input.setAttribute("max", field.max);
      if (field.pattern) {
        input.setAttribute("pattern", field.pattern);
        input.setAttribute("title", field.patternMessage || "Check the format of this value.");
      }
    }
    input.addEventListener("input", () => {
      delete input.dataset.auto;
      refresh();
    });
    input.addEventListener("change", () => {
      if (field.prefill) field.prefill(input.value, (key, value) => {
        const target = groupInputs && groupInputs[key];
        if (target && (target.input.value === "" || target.input.value === target.input.dataset.auto)) {
          target.input.value = value;
          target.input.dataset.auto = value;
        }
      }, (key) => {
        const target = groupInputs && groupInputs[key];
        return target ? target.input.value : "";
      });
      // Refresh after prefill so validation sees the prefilled values.
      refresh();
    });
    const wrap = el("div", {}, [label]);
    wrap.appendChild(input);
    if (field.hint && field.type !== "check") wrap.appendChild(el("p", { class: "hint", text: field.hint }));
    if (field.generate) {
      const button = el("button", { type: "button", text: field.generateLabel || "Generate a value" });
      button.style.marginTop = "0.5rem";
      button.addEventListener("click", () => {
        input.type = "text";
        input.value = field.generate();
        refresh();
      });
      wrap.appendChild(button);
    }
    const errorEl = el("p", { class: "field-error", hidden: "" });
    wrap.appendChild(errorEl);
    return { wrap, input, errorEl };
  };

  const renderScenario = (scenario) => {
    const card = el("section", { class: "card scenario" });
    const toggleId = `${scenario.id}-enabled`;
    const toggle = el("input", { id: toggleId, type: "checkbox", role: "switch" });
    toggle.addEventListener("change", () => {
      groupsWrap.hidden = !toggle.checked;
      refresh();
    });
    const toggleLabel = el("label", { class: "toggle-control", for: toggleId });
    toggleLabel.appendChild(toggle);
    toggleLabel.appendChild(el("span", { text: scenario.title }));
    card.appendChild(toggleLabel);
    if (scenario.description) card.appendChild(el("p", { class: "hint", html: scenario.description }));
    const groupsWrap = el("div", { hidden: true });
    const groupList = el("div");
    const state = { toggle, scenario, groups: [], repeat: !!scenario.repeat };

    const makeGroup = () => {
      const uid = `${scenario.id}-g${repeatUid++}`;
      const groupWrap = el("div", { class: "repeat-group" });
      const header = el("div", { class: "repeat-header" });
      const title = el("span", { class: "repeat-title" });
      header.appendChild(title);
      const remove = el("button", { type: "button", class: "repeat-remove", text: "Remove" });
      remove.addEventListener("click", () => {
        state.groups = state.groups.filter((g) => g !== group);
        groupWrap.remove();
        relabel();
        refresh();
      });
      header.appendChild(remove);
      groupWrap.appendChild(header);
      const inputs = {};
      for (const field of scenario.fields || []) {
        const scoped = { ...field, key: `${field.key}__${uid}` };
        const { wrap, input, getValue, errorEl } = fieldInput({ id: scenario.id }, scoped, inputs);
        inputs[field.key] = { input, field: scoped, holder: wrap.dataset.holder ? wrap : null, getValue, errorEl };
        groupWrap.appendChild(wrap);
      }
      groupList.appendChild(groupWrap);
      const group = { uid, wrap: groupWrap, inputs, title, remove };
      state.groups.push(group);
      return group;
    };

    const relabel = () => {
      state.groups.forEach((group, i) => {
        group.title.textContent = (scenario.itemLabel || "Entry") + ` ${i + 1}`;
        group.remove.hidden = state.groups.length < 2;
      });
    };

    let inputs = {};
    if (state.repeat) {
      const add = el("button", { type: "button", class: "repeat-add", text: scenario.addLabel || "Add another" });
      add.addEventListener("click", () => { makeGroup(); relabel(); refresh(); });
      groupsWrap.appendChild(groupList);
      groupsWrap.appendChild(add);
      makeGroup();
      relabel();
    } else {
      for (const field of scenario.fields || []) {
        const { wrap, input, getValue, errorEl } = fieldInput(scenario, field);
        inputs[field.key] = { input, field, holder: wrap.dataset.holder ? wrap : null, getValue, errorEl };
        groupsWrap.appendChild(wrap);
      }
      state.groups.push({ uid: null, wrap: groupsWrap, inputs });
    }
    card.appendChild(groupsWrap);
    const scenarioError = el("p", { class: "field-error", hidden: "" });
    card.appendChild(scenarioError);
    state.scenarioError = scenarioError;
    scenarioState.set(scenario.id, state);
    return card;
  };

  const groupValues = (group) => {
    const values = {};
    for (const [key, control] of Object.entries(group.inputs)) {
      if (control.getValue) values[key] = control.getValue();
      else values[key] = control.input && control.input.type === "checkbox" ? control.input.checked : control.input.value.trim();
    }
    return values;
  };

  const matchesShowIf = (values, showIf) => {
    if (typeof showIf === "function") return showIf(values);
    const value = values[showIf.key];
    const allowed = [].concat(showIf.equals);
    return allowed.includes(value);
  };

  const updateVisibility = () => {
    for (const state of scenarioState.values()) {
      for (const group of state.groups) {
        const values = groupValues(group);
        for (const { holder, field } of Object.values(group.inputs)) {
          if (holder) holder.hidden = !matchesShowIf(values, field.showIf);
        }
      }
    }
  };

  const validateGroup = (group) => {
    const problems = [];
    const values = groupValues(group);
    for (const [key, { input, field, holder }] of Object.entries(group.inputs)) {
      if (holder && holder.hidden) continue;
      const value = values[key];
      let message = null;
      if (field.required !== false && field.type !== "select" && value === "") {
        message = `Enter a value.`;
      } else if (field.pattern && value !== "" && !new RegExp(`^(?:${field.pattern})$`, field.patternFlags || "").test(value)) {
        message = field.patternMessage || `This value has an unexpected format.`;
      }
      if (message) problems.push({ message, key });
    }
    return { problems, values };
  };

  const clearFieldErrors = () => {
    for (const state of scenarioState.values()) {
      state.scenarioError.hidden = true;
      state.scenarioError.textContent = "";
      for (const group of state.groups) {
        for (const control of Object.values(group.inputs)) {
          if (!control.errorEl) continue;
          control.errorEl.hidden = true;
          control.errorEl.textContent = "";
          if (control.input) control.input.classList.remove("invalid");
        }
      }
    }
  };

  const showFieldError = (group, key, message) => {
    const control = group.inputs[key];
    if (!control || !control.errorEl || control.errorEl.hidden === false) return;
    control.errorEl.textContent = message;
    control.errorEl.hidden = false;
    if (control.input) control.input.classList.add("invalid");
  };

  const assemble = () => {
    const containerLines = [];
    const serviceLines = [];
    const envLines = [];
    const extraFiles = [];
    const problems = [];
    for (const state of scenarioState.values()) {
      if (!state.toggle.checked) continue;
      const groupResults = [];
      let scenarioProblems = [];
      for (const group of state.groups) {
        const { problems: fieldProblems, values } = validateGroup(group);
        for (const { message, key } of fieldProblems) {
          const control = group.inputs[key];
          if (control && control.errorEl) showFieldError(group, key, message);
          else scenarioProblems.push(message);
        }
        groupResults.push({ values, ok: fieldProblems.length === 0 });
      }
      if (scenarioProblems.length === 0) {
        if (state.scenario.validate) {
          const custom = state.scenario.validate(state.repeat ? groupResults.map((g) => g.values) : groupResults[0].values);
          scenarioProblems = scenarioProblems.concat(custom);
        }
      }
      if (scenarioProblems.length) {
        state.scenarioError.textContent = scenarioProblems.join(" ");
        state.scenarioError.hidden = false;
        problems.push(...scenarioProblems);
        continue;
      }
      const run = (values) => {
        const sub = (line) => line.replace(/\$\{(\w+)\}/g, (_, key) => values[key] !== undefined ? values[key] : `\${${key}}`);
        const built = state.scenario.build(values);
        containerLines.push(...(built.container || []).map(sub));
        serviceLines.push(...(built.service || []).map(sub));
        envLines.push(...(built.env || []).map(sub));
        extraFiles.push(...(built.files || []).map((file) => ({ ...file, content: file.content.map(sub).join("\n") + "\n" })));
      };
      if (state.repeat) groupResults.forEach((g) => run(g.values));
      else run(groupResults[0].values);
    }
    return { containerLines, serviceLines, envLines, extraFiles, problems };
  };

  // install.sh lives next to the files it installs (inside the .zip) and is
  // made for the fresh-install flow: run it from the live environment right
  // after `bootc install to-disk`, passing the same target disk. It also
  // works later on a rescued system. Every step is commented and spaced so
  // the commands can be run by hand instead of executing the script.
  const renderScript = (fileList) => {
    const deployRoot = "/mnt/newroot/sysroot/ostree/deploy/*/deploy/*.0";
    const lines = [
      "#!/usr/bin/env bash",
      "#",
      "# Installs the generated drop-in files into the system on INSTALL_DEVICE.",
      "#",
      "# Fresh install: from the live environment, right after the README's",
      "# `bootc install to-disk ... /dev/sdX` step, pass that same disk:",
      "#",
      "#   sudo bash install.sh /dev/sdX",
      "#",
      "# Already-installed system (rescued or running): pass its root partition",
      "# instead, e.g. sudo bash install.sh /dev/sda3.",
      "",
      "set -euo pipefail",
      "cd \"$(dirname \"$0\")\"",
      "",
      "# The disk or root partition to install into. Required: nothing here",
      "# guesses a device. Run lsblk to find it, e.g.:",
      "#   lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS",
      'INSTALL_DEVICE="${1:?pass the target device as argument 1, e.g. sudo bash install.sh /dev/sdX}"',
      "",
      "# ---------------------------------------------------------------------",
      "# Step 1 - Mount the system's root filesystem.",
      "# If the mount fails, undo later with: sudo umount /mnt/newroot",
      "# ---------------------------------------------------------------------",
      "sudo mkdir -p /mnt/newroot",
      'sudo mount "$INSTALL_DEVICE" /mnt/newroot',
      "",
      "# The deployment tree the files land in. If this prints nothing, the",
      "# device holds no bootc deployment: re-check INSTALL_DEVICE.",
      `ls -d ${deployRoot} 2>/dev/null || { echo "no deployment found on $INSTALL_DEVICE - wrong device?" >&2; exit 1; }`,
      "",
    ];
    let step = 2;
    for (const file of fileList) {
      lines.push("# ---------------------------------------------------------------------");
      lines.push(`# Step ${step} - Install ${file.name}.`);
      if (file.note) lines.push(`# ${String(file.note).replace(/^#\s*/, "")}`);
      lines.push("# By hand: run the command below from this script's directory,");
      lines.push(`# or copy ${file.name} wherever you like and adjust its path.`);
      lines.push("# ---------------------------------------------------------------------");
      lines.push(`sudo install -D -m ${file.mode} ${file.name} \\`);
      lines.push(`  ${deployRoot}/${file.dest}`);
      if (file.after) lines.push(file.after);
      lines.push("");
      step++;
    }
    lines.push("# ---------------------------------------------------------------------");
    lines.push(`# Step ${step} - Unmount and reboot.`);
    lines.push("# ---------------------------------------------------------------------");
    lines.push("sudo umount /mnt/newroot");
    lines.push('echo "Done. Reboot and remove the live environment."');
    return lines.join("\n") + "\n";
  };

  // Snippet for people who downloaded the .zip: list candidate devices,
  // unpack, and run the script against the chosen one.
  const renderQuick = () => [
    "# List candidate devices; pick the disk you installed to (never the live USB)",
    "lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS",
    "",
    `sudo unzip -o ~/${spec.bundleName} -d dropin`,
    "sudo bash dropin/install.sh /dev/REPLACE_WITH_TARGET_DEVICE",
    "rm -rf dropin",
  ].join("\n") + "\n";


  const makeBlobLink = (link, text, filename) => {
    if (link.dataset.url) URL.revokeObjectURL(link.dataset.url);
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    link.dataset.url = url;
    link.href = url;
    link.download = filename;
  };

  let blockUrls = [];

  const copyText = (btn, text) => {
    navigator.clipboard.writeText(text).then(() => {
      const original = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = original; }, 1200);
    });
  };

  // GitHub-style file block: name plus Copy/Download buttons in a header bar
  // over the file content, so each button is visibly bound to its file.
  const fileBlock = ({ name, text, downloadName, downloadLabel }) => {
    const copyBtn = el("button", { class: "file-btn", type: "button", text: "Copy" });
    copyBtn.addEventListener("click", () => copyText(copyBtn, text));
    const actions = [copyBtn];
    if (downloadName !== null) {
      const dlBtn = el("a", { class: "file-btn", text: downloadLabel || "Download" });
      makeBlobLink(dlBtn, text, downloadName || name);
      blockUrls.push(dlBtn.dataset.url);
      actions.push(dlBtn);
    }
    const body = el("pre", { class: "file-body" });
    body.textContent = text;
    const head = el("div", { class: "file-head" }, [
      el("span", { class: "file-name", text: name }),
      el("span", { class: "file-actions" }, actions),
    ]);
    return el("div", { class: "file-block" }, [head, body]);
  };

  const renderSection = (section, title, blocks) => {
    if (!section) return;
    section.hidden = blocks.length === 0;
    if (!blocks.length) return section.replaceChildren();
    section.replaceChildren(el("h4", { class: "group-title", text: title }), ...blocks.map(fileBlock));
  };

  const refresh = () => {
    updateVisibility();
    clearFieldErrors();
    const { containerLines, serviceLines, envLines, extraFiles, problems } = assemble();
    errors.hidden = problems.length === 0;
    errors.textContent = problems.length
      ? "Fix the highlighted fields above to generate your files."
      : "";
    if (problems.length) {
      result.hidden = true;
      return;
    }
    const anyScenario = [...scenarioState.values()].some((state) => state.toggle.checked);
    result.hidden = !anyScenario;
    if (!anyScenario) return;
    const dropin = ["# 20-custom.conf"];
    if (containerLines.length) dropin.push("[Container]", ...containerLines);
    if (serviceLines.length) {
      if (dropin.length) dropin.push("");
      dropin.push("[Service]", ...serviceLines);
    }
    const dropinText = dropin.join("\n") + "\n";
    const envText = envLines.length ? envLines.join("\n") + "\n" : "";
    const deployDest = (file) => file.dest || `etc/containers/systemd/${file.name}`;
    // Everything install.sh installs, in install order: drop-in, extras, env file.
    const fileList = [
      { name: "20-custom.conf", dest: `etc/containers/systemd/${spec.unit}.container.d/20-custom.conf`, mode: "0644" },
      ...extraFiles.map((file) => ({ name: file.name, dest: deployDest(file), mode: file.mode || "0644", note: file.note, after: file.after })),
    ];
    if (envLines.length) fileList.push({ name: spec.envFile.localName, dest: spec.envFile.path.replace(/^\/+/, ""), mode: "0600", note: "Only because a scenario above stores a secret in an env file:" });
    const scriptText = renderScript(fileList);
    renderSection(sections.dropin, "Drop-in", [{ name: "20-custom.conf", text: dropinText }]);
    renderSection(sections.volume, "Volume files", extraFiles.filter((file) => file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    renderSection(sections.env, "Environment file", envLines.length ? [{ name: spec.envFile.localName, text: envText }] : []);
    renderSection(sections.other, "Additional files", extraFiles.filter((file) => !file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    scriptBlock.hidden = false;
    scriptBlock.replaceChildren(fileBlock({ name: "install.sh", text: scriptText }));
    quickBlock.hidden = false;
    quickBlock.replaceChildren(fileBlock({ name: "unpack and run", text: renderQuick(), downloadName: null, downloadLabel: "" }));
    // The .zip always exists: install.sh plus every supporting file.
    if (downloadZip) {
      if (downloadZip.dataset.url) URL.revokeObjectURL(downloadZip.dataset.url);
      const zipFiles = [
        { name: "install.sh", content: scriptText, mode: 0o100755 },
        { name: "20-custom.conf", content: dropinText },
        ...extraFiles.map((file) => ({ name: file.name, content: file.content })),
        ...(envLines.length ? [{ name: spec.envFile.localName, content: envText }] : []),
      ];
      const url = URL.createObjectURL(makeZip(zipFiles));
      downloadZip.dataset.url = url;
      downloadZip.href = url;
      downloadZip.download = spec.bundleName;
    }
    blockUrls.forEach((url) => URL.revokeObjectURL(url));
    blockUrls = [];
  };

  window.buildDropinPage = () => {
    document.title = spec.title;
    document.querySelector("h1").textContent = spec.title;
    document.querySelector("#intro").innerHTML = spec.intro;
    for (const scenario of spec.scenarios) cards.appendChild(renderScenario(scenario));
    document.querySelector("#generate").addEventListener("click", refresh);
  };
})();
