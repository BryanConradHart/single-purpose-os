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


  // A Quadlet `Volume=` list accumulates across drop-ins, so a customization
  // that replaces a mount baked into the image's own unit must reset the list
  // (a bare `Volume=`) and restate the mounts worth keeping; adding a second
  // mount at the same container path is a hard podman error instead. `baked`
  // is the exact list of Volume= values the shipped unit declares and
  // `replaceDests` are the container paths the new mount supersedes.
  const restatedVolumeLines = (baked, replaceDests) => {
    const kept = (baked || []).filter((v) => !(replaceDests || []).includes((v.split(":")[1] || "")));
    return ["Volume=", ...kept.map((v) => `Volume=${v}`)];
  };
  window.customizerRestateVolumes = restatedVolumeLines;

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

  // Both modes share every generated file (the drop-ins, volume files, and
  // env files are byte-for-byte identical). Only install.sh/apply.sh and the
  // run snippet differ: fresh installs the image onto a target disk from live
  // media and edits the offline deployment it just created, while bootc switch
  // writes into the running system's /etc and switches it onto the image.
  // Fresh is the default because it is the flow the variant READMEs lead with.
  // Either script is complete with zero files: it installs or switches onto the
  // image's built-in defaults, so the output section is always usable.
  let mode = "fresh";
  let hasRendered = false;
  const modeField = document.querySelector("#mode-field");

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
    // A required scenario is always part of the output: its switch is shown
    // checked and locked so the reader sees it is on, and its fields stay open.
    if (scenario.required) {
      toggle.checked = true;
      toggle.disabled = true;
    } else if (scenario.defaultOn) {
      toggle.checked = true;
    }
    toggle.addEventListener("change", () => {
      groupsWrap.hidden = !toggle.checked;
      refresh();
    });
    const toggleLabel = el("label", { class: "toggle-control", for: toggleId });
    toggleLabel.appendChild(toggle);
    toggleLabel.appendChild(el("span", { text: scenario.title }));
    card.appendChild(toggleLabel);
    if (scenario.description) card.appendChild(el("p", { class: "hint", html: scenario.description }));
    // `hidden: false` must not set the attribute at all (setAttribute("hidden",
    // "false") still hides the element), so only hide when needed.
    const groupsWrap = el("div");
    if (!scenario.required) groupsWrap.hidden = true;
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

  // A scenario's build() may return `fragments: [{ dest, marker, content }]`.
  // The marker names a comment line of the form `# @@name@@` (optionally
  // `# @@name|default\ntext@@`, where \n splits the default into lines) inside
  // a file that some scenario produces for the same dest. At the end of
  // assembly every marker line is replaced by the fragment's lines, or by the
  // default lines, or removed. Because an unresolved marker is a comment, the
  // file stays valid either way, so independent toggles can each contribute one
  // block of a shared file.
  const MARKER_RE = /^# @@([A-Za-z0-9_]+)(?:\|([^@]*))?@@$/;
  const resolveFiles = (fileOrder, fileMap, fragmentMap, problems) => {
    const files = [];
    for (const dest of fileOrder) {
      const entry = fileMap.get(dest);
      const frags = fragmentMap.get(dest);
      const provided = new Set();
      const out = [];
      for (const line of entry.lines) {
        const m = line.trim().match(MARKER_RE);
        if (!m) { out.push(line); continue; }
        const [, name, def] = m;
        if (frags && frags.has(name)) { provided.add(name); out.push(...frags.get(name)); }
        else if (def) out.push(...def.split("\\n"));
      }
      if (frags) {
        for (const name of frags.keys()) {
          if (!provided.has(name)) problems.push(`The customization expected a "${name}" section in ${dest} and could not place it.`);
        }
      }
      files.push({ ...entry.meta, dest, content: out.join("\n") + "\n" });
    }
    // A fragment whose host file was never produced (e.g. its required file
    // scenario is off) has nowhere to go; report it rather than dropping it.
    for (const dest of fragmentMap.keys()) {
      if (!fileMap.has(dest)) problems.push(`A customization block targeted ${dest}, but no scenario produced that file.`);
    }
    return files;
  };

  const assemble = (quiet) => {
    const unitLines = [];
    const containerLines = [];
    const serviceLines = [];
    const envLines = [];
    const problems = [];
    const destEntries = [];
    const fileOrder = [];
    const fileMap = new Map();
    const fragmentMap = new Map();
    const addFile = (file) => {
      const dest = file.dest || `etc/containers/systemd/${file.name}`;
      if (!fileMap.has(dest)) {
        fileOrder.push(dest);
        fileMap.set(dest, { meta: { name: file.name, mode: file.mode, after: file.after, afterLive: file.afterLive }, lines: [] });
      }
      fileMap.get(dest).lines.push(...(file.raw ? file.content : file.content));
    };
    const addFragment = (frag) => {
      if (!fragmentMap.has(frag.dest)) fragmentMap.set(frag.dest, new Map());
      fragmentMap.get(frag.dest).set(frag.marker, frag.content);
    };
    // Passed to every build() as the second argument: lets one scenario read
    // whether another toggle is on and what its fields hold, so tightly
    // coupled output can live in separate cards without duplicating fields.
    const ctx = {
      enabled: (id) => { const s = scenarioState.get(id); return !!s && s.toggle.checked; },
      values: (id) => { const s = scenarioState.get(id); return s && s.groups.length ? groupValues(s.groups[0]) : {}; },
    };
    for (const state of scenarioState.values()) {
      // `alwaysBuild` scenarios contribute even while switched off (their
      // build() reads state.<id>.toggle.checked) so an "off" state can emit
      // its own counter-file, e.g. a drop-in disabling a container.
      if (!state.toggle.checked && !state.scenario.alwaysBuild) continue;
      const groupResults = [];
      let scenarioProblems = [];
      for (const group of state.groups) {
        const { problems: fieldProblems, values } = validateGroup(group);
        for (const { message, key } of fieldProblems) {
          const control = group.inputs[key];
          if (control && control.errorEl) { if (!quiet) showFieldError(group, key, message); }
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
        if (!quiet) {
          state.scenarioError.textContent = scenarioProblems.join(" ");
          state.scenarioError.hidden = false;
        }
        problems.push(...scenarioProblems);
        continue;
      }
      const run = (result) => {
        const values = result.values;
        const sub = (line) => line.replace(/\$\{(\w+)\}/g, (_, key) => values[key] !== undefined ? values[key] : `\${${key}}`);
        const built = state.scenario.build(values, state, ctx);
        for (const line of built.unit || []) {
          const value = sub(line);
          if (!unitLines.includes(value)) unitLines.push(value);
        }
        containerLines.push(...(built.container || []).map(sub));
        for (const line of built.service || []) {
          const value = sub(line);
          if (!serviceLines.includes(value)) serviceLines.push(value);
        }
        envLines.push(...(built.env || []).map(sub));
        for (const file of built.files || []) {
          addFile({ ...file, content: file.raw ? file.content : file.content.map(sub) });
        }
        for (const frag of built.fragments || []) {
          addFragment({ ...frag, content: frag.raw ? frag.content : frag.content.map(sub) });
        }
        if (state.scenario.dests) {
          for (const d of state.scenario.dests(values) || []) {
            if (d && d.dest) destEntries.push({ dest: d.dest, key: d.key, group: result.group, replaceable: d.replaceable });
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
      const reserved = new Map((spec.reservedDests || []).map((d) => [d.dest, d.reason]));
      const seenDest = new Map();
      for (const entry of destEntries) {
        if (reserved.has(entry.dest) && !entry.replaceable) {
          const message = `The image already mounts ${entry.dest}. ${reserved.get(entry.dest)}`;
          if (entry.group && entry.key) showFieldError(entry.group, entry.key, message);
          problems.push(`${entry.dest} is already used by the image; use a different container path.`);
          continue;
        }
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
    // If a scenario replaces a mount that the image unit bakes (spec.
    // bakedVolumes), Quadlet's accumulated Volume= list would end up with two
    // mounts on that container path. Reset the list once, up front, and
    // restate the baked mounts nobody replaced; the replacement mounts are
    // already in containerLines.
    if (problems.length === 0 && (spec.bakedVolumes || []).length) {
      const bakedDests = spec.bakedVolumes.map((v) => (v.split(":")[1] || ""));
      const replaced = new Set(destEntries.filter((e) => e.replaceable && bakedDests.includes(e.dest)).map((e) => e.dest));
      if (replaced.size) containerLines.unshift(...restatedVolumeLines(spec.bakedVolumes, [...replaced]));
    }
    // Fragment resolution only matters once every scenario validated; while
    // fields are broken the output is not rendered anyway, and reporting an
    // orphaned fragment on top of the real field errors would be noise.
    const extraFiles = problems.length === 0 ? resolveFiles(fileOrder, fileMap, fragmentMap, problems) : [];
    return { unitLines, containerLines, serviceLines, envLines, extraFiles, problems };
  };

  // install.sh lives next to the files it installs (inside the .zip) and is
  // also meant to be copied and pasted by hand. The header explains both
  // paths; everything below it is plain code.
  const renderFreshScript = (fileList) => {
    // The bundle is the install: the script runs `bootc install to-disk`
    // itself, then writes the generated files into the deployment it just
    // created, so a fresh machine comes up customized on its first boot.
    // bootc install wants the whole disk, but placing files needs the root
    // partition, whose name is not knowable in advance -- so the script
    // mounts each partition of the disk it just installed and keeps the one
    // whose sysroot holds a deployment. The deployment dir name contains an
    // unpredictable checksum, so it is listed with root privileges (the
    // mount is root-only).
    // Post-install steps use offline-capable host-side commands, not `chroot`:
    // on composefs images (this project's base) a deployment dir's /usr is an
    // empty mount point, so chrooting into it finds no binaries.
    const lines = [
      "#!/usr/bin/env bash",
      fileList.length
        ? `# Installs ${spec.image} onto a target disk and places the generated files,`
        : `# Installs ${spec.image} onto a target disk.`,
      fileList.length
        ? "# so the machine is customized from its very first boot."
        : "# The machine boots with the image's built-in defaults.",
      "#",
      "# Boot a live environment such as the Fedora Workstation Live image,",
      "# connect to the network, unpack this bundle, and run:",
      "#   sudo bash install.sh /dev/REPLACE_WITH_TARGET_DISK",
      "#",
      "# This ERASES the disk you name. Check the device first and pass the",
      "# whole disk (e.g. /dev/nvme0n1), never a partition and never the",
      "# live USB:",
      "#   lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS",
      "",
      "set -euo pipefail",
      'cd "$(dirname \"$0\")"',
      `IMAGE_REF="${spec.image}:latest"`,
      'TARGET_DISK="${1:?pass the target disk as argument 1, e.g. sudo bash install.sh /dev/nvme0n1 (list candidates with lsblk)}"',
      "",
      "# Install the image onto the disk. This erases it.",
      "sudo podman run --rm --privileged --pid=host \\",
      "  -v /var/lib/containers:/var/lib/containers \\",
      "  -v /dev:/dev \\",
      "  --security-opt label=type:unconfined_t \\",
      '  "$IMAGE_REF" \\',
      '  bootc install to-disk --wipe --generic-image "$TARGET_DISK"',
      "",
    ];
    if (fileList.length) {
      lines.push(
        "# Mount the root partition (the one holding the new deployment)",
        "# and place the generated files.",
        "sudo mkdir -p /mnt/newroot",
        "trap 'sudo umount /mnt/newroot 2>/dev/null || true' EXIT",
        'DEPLOY=""',
        'for part in $(lsblk -npo NAME "$TARGET_DISK"); do',
        '  sudo mount "$part" /mnt/newroot 2>/dev/null || continue',
        `  DEPLOY=$(sudo sh -c 'ls -d /mnt/newroot/sysroot/ostree/deploy/*/deploy/*.[0-9] 2>/dev/null' | head -n1 || true)`,
        '  if [ -n "$DEPLOY" ]; then break; fi',
        '  sudo umount /mnt/newroot',
        "done",
        '[ -n "$DEPLOY" ] || { echo "found no bootc deployment on $TARGET_DISK - wrong device?" >&2; exit 1; }',
        "",
      );
    }
    for (const file of fileList) {
      lines.push(`sudo install -D -m ${file.mode} "${file.name}" \\`);
      lines.push(`  "$DEPLOY/${file.dest}"`);
      if (file.after) lines.push(file.after);
      lines.push("");
    }
    lines.push('echo "Done. Reboot, remove the live environment, then sign in as core"');
    lines.push('echo "(temporary password core, you choose a new one on first login)."');
    return lines.join("\n") + "\n";
  };

  // The same files, applied to the machine you are logged into right now:
  // switch it onto the image and reboot into it. The files are written to
  // /etc first -- /etc is user-owned and survives a bootc switch, so after
  // the reboot the service comes up on the new image already customized.
  // Anything already at a target path is copied aside first: the machine may
  // already carry hand-written drop-ins or a previous customizer run, and
  // nothing is overwritten silently. With no files to place the script is a
  // plain `bootc switch`, which is still worth handing out on its own.
  const renderLiveScript = (fileList) => {
    const lines = [
      "#!/usr/bin/env bash",
      `# Switches the machine you are running on onto ${spec.image}`,
      fileList.length
        ? "# and places the generated files so they are active when it comes back up."
        : "# and reboots into it.",
      "#",
      "# Run this ON the machine you want to change:",
      "#   sudo bash apply.sh",
      "#",
      ...(fileList.length
        ? ["# Any file this would replace is first copied to <name>.bak-<timestamp>,",
           "# so existing customization on this machine is never lost.",
           ""]
        : []),
      "set -euo pipefail",
      'cd "$(dirname \"$0\")"',
      `IMAGE_REF="${spec.image}:latest"`,
    ];
    if (fileList.length) {
      lines.push(
        'stamp="$(date +%Y%m%d-%H%M%S)"',
        "",
        "# install_live MODE SOURCE DEST -- DEST is an absolute /etc path; an",
        "# existing file is backed up before the new one is written.",
        "install_live() {",
        "  local mode=$1 src=$2 dest=$3",
        "  if [ -e \"$dest\" ]; then",
        "    sudo cp -a \"$dest\" \"$dest.bak-$stamp\"",
        "    echo \"backed up existing $dest as $dest.bak-$stamp\"",
        "  fi",
        "  sudo install -D -m \"$mode\" \"$src\" \"$dest\"",
        "}",
        "",
        "# Place the generated files. /etc survives the switch, so these are",
        "# in place before the new image boots.",
        "",
      );
    }
    for (const file of fileList) {
      if (file.protect) {
        // Some files must never be silently replaced on a running machine:
        // e.g. an encryption key whose loss makes existing data unreadable.
        // The guard aborts before anything is written; replacing deliberately
        // requires removing the existing file first.
        lines.push(
          `if [ -e "/${file.dest}" ] && sudo grep -Eq '${file.protect.pattern}' "/${file.dest}" 2>/dev/null; then`,
          `  echo "REFUSING to replace /${file.dest}: ${file.protect.warning}" >&2`,
          '  echo "If you are certain the existing file may be destroyed, remove it and run this script again." >&2',
          "  exit 1",
          "fi",
          "",
        );
      }
      lines.push(`install_live ${file.mode} "${file.name}" "/${file.dest}"`);
      if (file.afterLive) lines.push(...[].concat(file.afterLive));
      lines.push("");
    }
    lines.push("# Switch this machine onto the image.");
    lines.push('sudo bootc switch --transport registry "$IMAGE_REF"');
    lines.push("");
    lines.push(fileList.length
      ? "# Reboot into it. The service starts on the new image with the files"
      : "# Reboot into it.");
    lines.push(fileList.length
      ? "# above already in place."
      : "# The service is already running the image's defaults.");
    lines.push('echo "Done. Reboot now: sudo systemctl reboot"');
    return lines.join("\n") + "\n";
  };

  const renderScript = (fileList) =>
    mode === "live" ? renderLiveScript(fileList) : renderFreshScript(fileList);
  const scriptName = () => (mode === "live" ? "apply.sh" : "install.sh");

  // Snippet for people who downloaded the .zip: how to unpack and run it.
  // The context (copy to the machine / boot live media, pick the target disk)
  // lives in the intro paragraph above the snippet, so the commands here are
  // kept bare.
  const renderQuick = () => {
    if (mode === "live") {
      return [
        `sudo unzip -o ${spec.bundleName} -d custom`,
        "sudo bash custom/apply.sh",
        "rm -rf custom",
        "sudo systemctl reboot",
      ].join("\n") + "\n";
    }
    return [
      "# List candidate disks and pick the target (never the live USB)",
      "lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS",
      `sudo unzip -o ~/${spec.bundleName} -d custom`,
      "sudo bash custom/install.sh /dev/REPLACE_WITH_TARGET_DISK",
      "rm -rf custom",
    ].join("\n") + "\n";
  };

  // True once any enabled scenario contributes a file to the bundle. The
  // scripts are complete without files -- they just install or switch onto
  // the image's defaults -- so the output section never goes empty.
  let filesPresent = false;
  const anyFiles = () => filesPresent;

  // The output section describes the bundle even when no scenario is enabled:
  // the scripts are complete on their own, so the defaults are installable
  // without touching the form at all.
  const bundleIntroText = () => (mode === "live"
    ? (spec.bundleIntroLive || (anyFiles()
        ? 'Download the .zip: it contains <code>apply.sh</code> and every file below. Copy it to the machine you want to change and run it there: it places these files (backing up anything already present), switches the machine onto this image, and asks you to reboot. After the reboot the service runs the new image with your customization already in place:'
        : 'Download the .zip: it contains <code>apply.sh</code>. Copy it to the machine you want to change and run it there: it switches the machine onto this image and asks you to reboot. The image runs with its built-in defaults:'))
    : (spec.bundleIntroFresh || (anyFiles()
        ? 'Download the .zip: it contains <code>install.sh</code> and every file below. Boot a live environment and run the script with your target disk as its argument: it installs this image onto the disk (erasing it) and places these files before the first boot:'
        : 'Download the .zip: it contains <code>install.sh</code>. Boot a live environment and run the script with your target disk as its argument: it installs this image onto the disk (erasing it) and the machine boots with the image\'s built-in defaults:')));

  // The fresh / bootc switch choice sits at the top of the output section,
  // right where the files appear: it selects which complete install flow the
  // bundle drives, so it belongs with them, not above the form. It is always
  // visible -- even with zero customization the bundle installs the image,
  // and someone who just wants the plain `bootc switch` command should be
  // able to take it. Radio inputs keep it keyboard- and screen-reader-
  // friendly; the segmented look is styling only.
  const MODE_OPTIONS = [
    { value: "fresh", title: "Fresh install", note: "From live media: install the image onto a disk and customize it before its first boot." },
    { value: "live", title: "bootc switch", note: "On the target host: place these files, switch onto the image, and reboot into it; existing files are backed up first." },
  ];
  const modeNote = () => {
    const option = MODE_OPTIONS.find((o) => o.value === mode);
    if (mode === "live" && !anyFiles()) return "On the target host: switch onto the image and reboot into it.";
    if (mode === "fresh" && !anyFiles()) return "From live media: install the image onto a disk and boot with its built-in defaults.";
    return option.note;
  };
  const renderModeField = () => {
    if (!modeField) return;
    modeField.textContent = "";
    const group = el("div", { class: "mode-tabs", role: "radiogroup", "aria-label": "Where to apply these files" });
    const caption = el("p", { class: "mode-caption" });
    for (const option of MODE_OPTIONS) {
      const id = `mode-${option.value}`;
      const radio = el("input", { type: "radio", name: "mode", id, value: option.value });
      radio.checked = mode === option.value;
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        mode = option.value;
        caption.textContent = modeNote();
        refresh();
      });
      const label = el("label", { class: "mode-tab", for: id });
      label.appendChild(radio);
      label.appendChild(el("span", { text: option.title }));
      group.appendChild(label);
    }
    caption.textContent = modeNote();
    group.appendChild(caption);
    modeField.appendChild(group);
  };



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
    // On the very first render nothing is filled in yet; a required scenario
    // would immediately scream at an empty form. Errors appear as soon as the
    // reader interacts.
    const firstRender = !hasRendered;
    hasRendered = true;
    const { unitLines, containerLines, serviceLines, envLines, extraFiles, problems } = assemble(firstRender);
    errors.hidden = problems.length === 0 || firstRender;
    errors.textContent = problems.length
      ? "Fix the highlighted fields above to generate your files."
      : "";
    const anyScenario = [...scenarioState.values()].some((state) => state.toggle.checked);
    // The scripts work with no scenario enabled at all -- they install or
    // switch onto the image's built-in defaults -- so the whole output
    // section is always live. `ready` only guards against half-filled fields:
    // while an enabled scenario has invalid input there is nothing trustworthy
    // to show yet.
    const ready = !anyScenario || problems.length === 0;
    // The main container drop-in only exists when a scenario contributes
    // unit/container/service lines; scenarios that ship their own files (e.g.
    // automatic updates) must not force out an empty 20-custom.conf.
    const hasDropin = unitLines.length > 0 || containerLines.length > 0 || serviceLines.length > 0;
    const dropin = ["# 20-custom.conf"];
    if (unitLines.length) dropin.push("[Unit]", ...unitLines);
    if (containerLines.length) dropin.push("[Container]", ...containerLines);
    if (serviceLines.length) {
      if (dropin.length) dropin.push("");
      dropin.push("[Service]", ...serviceLines);
    }
    const dropinText = hasDropin ? dropin.join("\n") + "\n" : "";
    const envText = envLines.length ? envLines.join("\n") + "\n" : "";
    const deployDest = (file) => file.dest || `etc/containers/systemd/${file.name}`;
    // Variants whose units are rootless user Quadlets override where the
    // generated drop-in lands (e.g. etc/containers/systemd/users/1000) and
    // which unit it belongs to; everything else uses the rootful default.
    const dropinDir = spec.dropinDir || "etc/containers/systemd";
    const dropinUnit = spec.dropinUnit || spec.unit;
    const dropinDest = `${dropinDir}/${dropinUnit}.container.d/20-custom.conf`;
    // Everything the script installs, in install order: drop-in, extras, env file.
    const fileList = ready ? [
      ...(hasDropin ? [{ name: "20-custom.conf", dest: dropinDest, mode: "0644" }] : []),
      ...extraFiles.map((file) => ({ name: file.name, dest: deployDest(file), mode: file.mode || "0644", after: file.after, afterLive: file.afterLive })),
    ] : [];
    if (ready && envLines.length) fileList.push({ name: spec.envFile.localName, dest: spec.envFile.path.replace(/^\/+/, ""), mode: "0600", protect: spec.envFile.protect });
    filesPresent = fileList.length > 0;
    if (bundleEmpty) bundleEmpty.hidden = true;
    if (bundleIntro) {
      bundleIntro.hidden = !ready;
      // The wording differs by mode and by whether the bundle carries files.
      if (ready) bundleIntro.innerHTML = bundleIntroText();
    }
    if (bundleFiles) bundleFiles.hidden = !filesPresent;
    if (modeField) modeField.hidden = false;
    setBundleEnabled(ready);
    quickBlock.replaceChildren(fileBlock({ name: mode === "live" ? "run on the target host" : "unpack and run", text: renderQuick(), downloadName: null, downloadLabel: "" }));
    if (!ready) {
      // Drop the previous render's blocks; their blob URLs are already gone.
      for (const section of Object.values(sections)) section?.replaceChildren();
      scriptBlock.hidden = true;
      return;
    }
    const scriptText = renderScript(fileList);
    renderSection(sections.custom, "Drop-in", hasDropin ? [{ name: "20-custom.conf", text: dropinText }] : []);
    renderSection(sections.volume, "Volume files", extraFiles.filter((file) => file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    renderSection(sections.env, "Environment file", envLines.length ? [{ name: spec.envFile.localName, text: envText }] : []);
    renderSection(sections.other, "Additional files", extraFiles.filter((file) => !file.name.endsWith(".volume")).map((file) => ({ name: file.name, text: file.content })));
    scriptBlock.hidden = false;
    scriptBlock.replaceChildren(fileBlock({ name: scriptName(), text: scriptText }));
    // The .zip always exists: the script plus every supporting file.
    if (downloadZip) {
      if (downloadZip.dataset.url) URL.revokeObjectURL(downloadZip.dataset.url);
      const zipFiles = [
        { name: scriptName(), content: scriptText, mode: 0o100755 },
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
    renderModeField();
    for (const scenario of spec.scenarios) cards.appendChild(renderScenario(scenario));
    const generate = document.querySelector("#generate");
    if (generate) generate.addEventListener("click", refresh);
    refresh();
  };
})();
