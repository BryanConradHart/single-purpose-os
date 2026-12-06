// Shared engine for the installation customizer pages.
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


  const spec = window.CUSTOMIZER_SPEC;
  let repeatUid = 0;
  const form = document.querySelector("#scenario-form");
  const cards = document.querySelector("#scenarios");
  const scriptBlock = document.querySelector("#script-block");
  const quickBlock = document.querySelector("#quick-block");
  const downloadZip = document.querySelector("#download-zip");
  const bundleIntro = document.querySelector("#bundle-intro");
  const bundleEmpty = document.querySelector("#bundle-empty");
  const bundleFiles = document.querySelector("#bundle-files");
  const sections = {
    custom: document.querySelector("#sec-custom"),
    volume: document.querySelector("#sec-volume"),
    env: document.querySelector("#sec-env"),
    other: document.querySelector("#sec-other"),
  };
  if (spec && !spec.bundleName) spec.bundleName = "install-customization.zip";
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
      // Visible fields are required by default; fields gated by `showIf` are
      // skipped while hidden, so this makes them required per backend.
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
    const destEntries = [];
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
        groupResults.push({ values, ok: fieldProblems.length === 0, group });
      }
      // A group with failing fields must never be built, even when the
      // scenario-level validate() tolerates it (e.g. the volume factory
      // skips unnamed groups): half-filled repeat groups would otherwise
      // emit broken files that install.sh then installs.
      if (groupResults.some((g) => !g.ok) && scenarioProblems.length === 0) {
        scenarioProblems.push("Fix the highlighted fields in this scenario.");
      }
      if (scenarioProblems.length === 0 && state.scenario.validate) {
        // validate() may return plain strings (shown on the scenario) or
        // { message, key, groupIndex } objects, which highlight the offending
        // field so the error sits next to what is wrong.
        const custom = [].concat(state.scenario.validate(state.repeat ? groupResults.map((g) => g.values) : groupResults[0].values) || []);
        for (const item of custom) {
          if (typeof item === "string") { scenarioProblems.push(item); continue; }
          const group = state.groups[item.groupIndex ?? 0];
          if (group && group.inputs[item.key]) {
            showFieldError(group, item.key, item.message);
            if (!scenarioProblems.length) scenarioProblems.push("Fix the highlighted fields in this scenario.");
          } else {
            scenarioProblems.push(item.message);
          }
        }
      }
      if (scenarioProblems.length) {
        state.scenarioError.textContent = scenarioProblems.join(" ");
        state.scenarioError.hidden = false;
        problems.push(...scenarioProblems);
        continue;
      }
      const run = (result) => {
        const values = result.values;
        const sub = (line) => line.replace(/\$\{(\w+)\}/g, (_, key) => values[key] !== undefined ? values[key] : `\${${key}}`);
        const built = state.scenario.build(values);
        containerLines.push(...(built.container || []).map(sub));
        serviceLines.push(...(built.service || []).map(sub));
        envLines.push(...(built.env || []).map(sub));
        extraFiles.push(...(built.files || []).map((file) => ({ ...file, content: (file.raw ? file.content : file.content.map(sub)).join("\n") + "\n" })));
        if (state.scenario.dests) {
          for (const d of state.scenario.dests(values) || []) {
            if (d && d.dest) destEntries.push({ dest: d.dest, key: d.key, group: result.group });
          }
        }
      };
      if (state.repeat) groupResults.forEach(run);
      else run(groupResults[0]);
    }
    // Podman rejects duplicate Volume destinations (list entries accumulate,
    // so neither mount can override the other). Scenarios declare the
    // container paths they mount via dests(); a collision is reported on
    // both offending mounts' fields so the error sits next to what is wrong.
    if (problems.length === 0) {
      const seenDest = new Map();
      for (const entry of destEntries) {
        const earlier = seenDest.get(entry.dest);
        if (earlier) {
          const message = `Two mounts use the container path ${entry.dest}.`;
          for (const e of [earlier, entry]) {
            if (e.group && e.key) showFieldError(e.group, e.key, message);
          }
          problems.push(`Two mounts use the container path ${entry.dest}; change one of their paths or turn one scenario off.`);
        } else {
          seenDest.set(entry.dest, entry);
        }
      }
    }
    return { containerLines, serviceLines, envLines, extraFiles, problems };
  };

  // install.sh lives next to the files it installs (inside the .zip) and is
  // also meant to be copied and pasted by hand. The header explains both
  // paths; everything below it is plain code.
  const renderScript = (fileList) => {
    // The deployment dir path contains an unpredictable checksum, so it is
    // resolved with a glob BEFORE use: a mid-path glob that matches nothing
    // stays literal and `install -D` would create junk directories named `*`
    // while exiting 0. nullglob makes a non-matching glob expand to nothing,
    // and the count check then fails loudly. Exactly one deployment is
    // required: the script runs right after `bootc install to-disk`, which
    // wiped the disk; anything else means the wrong device or not a fresh
    // install, and other deployments are deliberately left untouched.
    // Post-install steps use offline-capable host-side commands, not `chroot`:
    // on composefs images (this project's base) a deployment dir's /usr is an
    // empty mount point, so chrooting into it finds no binaries.
    const lines = [
      "#!/usr/bin/env bash",
      "# Installs the generated drop-in files onto the target disk.",
      "#",
      "# From a live environment, right after the README's",
      "# `bootc install to-disk ... /dev/sdX` step, run:",
      "#   sudo bash install.sh /dev/sdX3",
      "# (pass the installed system's root partition, not the whole disk;",
      "# find it with `lsblk`)",
      "#",
      "# Copy-pasting by hand? Skip the next three lines -- they only make",
      "# the file runnable as a script -- and set the device yourself:",
      "#   INSTALL_DEVICE=/dev/sdX3",
      "",
      "set -euo pipefail",
      "cd \"$(dirname \"$0\")\"",
      'INSTALL_DEVICE="${1:?pass the installed root partition as argument 1, e.g. sudo bash install.sh /dev/sda3 (find it with lsblk)}"',
      "",
      "sudo mkdir -p /mnt/newroot",
      "sudo mount \"$INSTALL_DEVICE\" /mnt/newroot",
      "trap 'sudo umount /mnt/newroot 2>/dev/null || true' EXIT",
      "shopt -s nullglob",
      'DEPLOYS=(/mnt/newroot/sysroot/ostree/deploy/*/deploy/*.[0-9])',
      "shopt -u nullglob",
      '[ ${#DEPLOYS[@]} -eq 1 ] || { echo "expected exactly one deployment on $INSTALL_DEVICE (found ${#DEPLOYS[@]}) - wrong device, or not a fresh install?" >&2; exit 1; }',
      'DEPLOY="${DEPLOYS[0]}"',
      "",
    ];
    for (const file of fileList) {
      lines.push(`sudo install -D -m ${file.mode} ${file.name} \\`);
      lines.push(`  "$DEPLOY/${file.dest}"`);
      if (file.after) lines.push(file.after);
      lines.push("");
    }
    lines.push('echo "Done. Reboot and remove the live environment."');
    return lines.join("\n") + "\n";
  };

  // Snippet for people who downloaded the .zip: list candidate devices,
  // unpack, and run the script against the installed root partition.
  const renderQuick = () => [
    "# List candidate devices; pick the installed root partition (never the live USB)",
    "lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS",
    "",
    `sudo unzip -o ~/${spec.bundleName} -d custom`,
    "sudo bash custom/install.sh /dev/REPLACE_WITH_ROOT_PARTITION",
    "rm -rf custom",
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

  // For "at least one of these optional fields must be filled" rules: flag
  // every blank candidate so the error sits on the fields that are empty.
  const requireAny = (values, keys, message) =>
    keys.some((key) => values[key])
      ? []
      : keys.map((key) => ({ message, key }));
  window.customizerRequireAny = requireAny;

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

  const setBundleEnabled = (enabled) => {
    if (!downloadZip) return;
    downloadZip.classList.toggle("is-disabled", !enabled);
    if (enabled) downloadZip.removeAttribute("aria-disabled");
    else downloadZip.setAttribute("aria-disabled", "true");
  };

  if (downloadZip) {
    downloadZip.addEventListener("click", (event) => {
      if (downloadZip.classList.contains("is-disabled")) event.preventDefault();
    });
  }

  const refresh = () => {
    // Revoke the previous render's blob URLs before building new ones;
    // revoking after would kill the links this render just created.
    blockUrls.forEach((url) => URL.revokeObjectURL(url));
    blockUrls = [];
    updateVisibility();
    clearFieldErrors();
    const { containerLines, serviceLines, envLines, extraFiles, problems } = assemble();
    errors.hidden = problems.length === 0;
    errors.textContent = problems.length
      ? "Fix the highlighted fields above to generate your files."
      : "";
    const anyScenario = [...scenarioState.values()].some((state) => state.toggle.checked);
    // The unpack-and-run snippet and the (disabled) download are always on the
    // page, so someone holding a previously built .zip needs nothing else.
    // Everything else appears once a scenario is enabled and every field is valid.
    const ready = anyScenario && problems.length === 0;
    if (bundleEmpty) {
      bundleEmpty.textContent = "Enable a scenario above to generate your files.";
      bundleEmpty.hidden = anyScenario;
    }
    if (bundleIntro) bundleIntro.hidden = !ready;
    if (bundleFiles) bundleFiles.hidden = !ready;
    setBundleEnabled(ready);
    quickBlock.replaceChildren(fileBlock({ name: "unpack and run", text: renderQuick(), downloadName: null, downloadLabel: "" }));
    if (!ready) {
      // Drop the previous render's blocks; their blob URLs are already gone.
      for (const section of Object.values(sections)) section?.replaceChildren();
      scriptBlock.hidden = true;
      return;
    }
    // The main container drop-in only exists when a scenario contributes
    // container/service lines; scenarios that ship their own files (e.g.
    // automatic updates) must not force out an empty 20-custom.conf.
    const hasDropin = containerLines.length > 0 || serviceLines.length > 0;
    const dropin = ["# 20-custom.conf"];
    if (containerLines.length) dropin.push("[Container]", ...containerLines);
    if (serviceLines.length) {
      if (dropin.length) dropin.push("");
      dropin.push("[Service]", ...serviceLines);
    }
    const dropinText = hasDropin ? dropin.join("\n") + "\n" : "";
    const envText = envLines.length ? envLines.join("\n") + "\n" : "";
    const deployDest = (file) => file.dest || `etc/containers/systemd/${file.name}`;
    // Everything install.sh installs, in install order: drop-in, extras, env file.
    const fileList = [
      ...(hasDropin ? [{ name: "20-custom.conf", dest: `etc/containers/systemd/${spec.unit}.container.d/20-custom.conf`, mode: "0644" }] : []),
      ...extraFiles.map((file) => ({ name: file.name, dest: deployDest(file), mode: file.mode || "0644", after: file.after })),
    ];
    if (envLines.length) fileList.push({ name: spec.envFile.localName, dest: spec.envFile.path.replace(/^\/+/, ""), mode: "0600" });
    const scriptText = renderScript(fileList);
    renderSection(sections.custom, "Drop-in", hasDropin ? [{ name: "20-custom.conf", text: dropinText }] : []);
    renderSection(sections.volume, "Volume files", extraFiles.filter((file) => file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    renderSection(sections.env, "Environment file", envLines.length ? [{ name: spec.envFile.localName, text: envText }] : []);
    renderSection(sections.other, "Additional files", extraFiles.filter((file) => !file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    scriptBlock.hidden = false;
    scriptBlock.replaceChildren(fileBlock({ name: "install.sh", text: scriptText }));
    // The .zip always exists: install.sh plus every supporting file.
    if (downloadZip) {
      if (downloadZip.dataset.url) URL.revokeObjectURL(downloadZip.dataset.url);
      const zipFiles = [
        { name: "install.sh", content: scriptText, mode: 0o100755 },
        ...(hasDropin ? [{ name: "20-custom.conf", content: dropinText }] : []),
        ...extraFiles.map((file) => ({ name: file.name, content: file.content, ...(file.mode ? { mode: parseInt(file.mode, 8) } : {}) })),
        ...(envLines.length ? [{ name: spec.envFile.localName, content: envText, mode: 0o100600 }] : []),
      ];
      const url = URL.createObjectURL(makeZip(zipFiles));
      downloadZip.dataset.url = url;
      downloadZip.href = url;
      downloadZip.download = spec.bundleName;
    }
  };

  window.buildCustomizerPage = () => {
    document.title = spec.title;
    document.querySelector("h1").textContent = spec.title;
    document.querySelector("#intro").innerHTML = spec.intro;
    for (const scenario of spec.scenarios) cards.appendChild(renderScenario(scenario));
    const generate = document.querySelector("#generate");
    if (generate) generate.addEventListener("click", refresh);
    refresh();
  };
})();
