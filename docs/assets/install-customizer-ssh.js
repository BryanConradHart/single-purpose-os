// SSH keys scenario factory for the installation customizer.
//
// Loads BEFORE the page's CUSTOMIZER_SPEC script (install-customizer.js
// loads after it, which is too late for spec-time factories).
//
// Authorizes root's SSH keys on the installed system via a tmpfiles.d
// drop-in, exactly what upstream bootc's `--root-ssh-authorized-keys` flag
// writes (that flag is silently broken on composefs images upstream, so we
// write the same drop-in ourselves). systemd-tmpfiles creates the
// correctly labeled authorized_keys at first boot, which avoids any
// offline SELinux relabeling in install.sh. The image's first-boot service
// copies root's authorized_keys to the `core` user when core has none, so
// the keys authorize both accounts.
//
// The widget is a list of key cards: paste key lines and/or drop or pick
// .pub files to add keys; each key gets a card with a Remove button.
// Duplicate keys are merged away.
//
// config: { id?, title?, description? }.
window.customizerSshKeys = function (config) {
  config = config || {};
  const KEY_LINE = "(?:(?:ssh|ecdsa)-[a-z0-9-]+\\s+[A-Za-z0-9+/]+={0,2}(?:\\s+\\S+)?)";
  const KEY_RE = new RegExp(`^${KEY_LINE}$`);
  const KEY_TYPE_LABEL = { "ssh-ed25519": "ed25519", "ssh-rsa": "rsa", "ssh-ed448": "ed448", "ecdsa-sha2-nistp256": "ecdsa" };
  const shortLabel = (line) => {
    const [type, blob, comment] = line.split(/\s+/);
    const kind = KEY_TYPE_LABEL[type] || (type || "").replace(/^ssh-/, "") || "key";
    const tail = (blob || "").slice(-6);
    const label = comment ? comment : `${kind}${tail ? " " + tail : ""}`;
    return label.length > 40 ? label.slice(0, 40) + "â€¦" : label;
  };
  const keyId = (line) => {
    // Deterministic short ID over the key blob so cards feel like ssh's output.
    const blob = line.split(/\s+/)[1] || "";
    let h = 0;
    for (let i = 0; i < blob.length; i++) h = ((h << 5) - h + blob.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16).padStart(8, "0").slice(0, 8);
  };
  return {
    id: config.id || "ssh-keys",
    title: config.title || "SSH keys for headless login",
    description: config.description ||
      "Authorize your SSH public key(s) before first boot, so you can sign in over SSH without the console. Paste key lines and/or drop or choose <code>.pub</code> files; each becomes a card you can remove. The keys land in root's <code>authorized_keys</code> at first boot, and first boot copies them to the <code>core</code> user, so they work for either account. Later, delete the <code>root-ssh.conf</code> drop-in (and <code>authorized_keys</code>) on the machine to retire these keys for good.",
    fields: [
      {
        key: "keys",
        label: "",
        required: false,
        create: ({ el, refresh }) => {
          const keys = []; // { id, line, source }
          let nextId = 1;

          const wrap = el("div", { class: "ssh-keys-field" });
          const list = el("div", { class: "ssh-key-list" });
          const empty = el("p", { class: "hint", text: "No keys yet: paste a line below, or drop .pub files here." });
          wrap.appendChild(list);
          wrap.appendChild(empty);

          const dropZone = el("div", { class: "ssh-drop" });
          const dropText = el("p", { class: "ssh-drop-text", text: "Drag .pub files here" });
          const fileInput = el("input", { type: "file", accept: ".pub,text/plain", multiple: "", class: "ssh-file-input" });
          const browse = el("button", { type: "button", class: "ssh-browse", text: "or choose files" });
          browse.addEventListener("click", () => fileInput.click());
          dropZone.appendChild(dropText);
          dropZone.appendChild(browse);
          dropZone.appendChild(fileInput);
          wrap.appendChild(dropZone);

          const pasteRow = el("div", { class: "ssh-paste-row" });
          const pasteArea = el("textarea", {
            class: "ssh-paste",
            autocomplete: "off",
            spellcheck: "false",
            placeholder: "Paste public key lines here (one per line), exactly as in a .pub file",
          });
          const addBtn = el("button", { type: "button", text: "Add keys" });
          pasteRow.appendChild(pasteArea);
          pasteRow.appendChild(addBtn);
          wrap.appendChild(pasteRow);

          const errorEl = el("p", { class: "field-error", hidden: "" });
          wrap.appendChild(errorEl);

          const render = () => {
            list.textContent = "";
            empty.hidden = keys.length > 0;
            for (const key of keys) {
              const card = el("div", { class: "ssh-key-card" });
              const info = el("div", { class: "ssh-key-info" });
              info.appendChild(el("span", { class: "ssh-key-label", text: shortLabel(key.line) }));
              info.appendChild(el("span", { class: "ssh-key-meta", text: `${keyId(key.line)} Â· ${key.source}` }));
              const remove = el("button", { type: "button", class: "ssh-key-remove", text: "Remove", "aria-label": "Remove this key" });
              remove.addEventListener("click", () => {
                const idx = keys.indexOf(key);
                if (idx !== -1) keys.splice(idx, 1);
                render();
                refresh();
              });
              card.appendChild(info);
              card.appendChild(remove);
              list.appendChild(card);
            }
          };

          const showResult = (rejected) => {
            if (rejected.length) {
              const first = rejected[0];
              errorEl.textContent = `${rejected.length} line${rejected.length === 1 ? "" : "s"} did not look like a public key and ${rejected.length === 1 ? "was" : "were"} skipped: "${first.slice(0, 40)}${first.length > 40 ? "â€¦" : ""}"${rejected.length > 1 ? ` (and ${rejected.length - 1} more)` : ""}. Each key must start with a key type such as ssh-ed25519 or ssh-rsa.`;
              errorEl.hidden = false;
            } else {
              errorEl.hidden = true;
              errorEl.textContent = "";
            }
          };

          const addLines = (lines, source) => {
            const existing = new Set(keys.map((k) => k.line));
            const rejected = [];
            for (const raw of lines) {
              const line = (raw || "").trim();
              if (!line) continue;
              if (!KEY_RE.test(line)) { rejected.push(line); continue; }
              if (existing.has(line)) continue;
              existing.add(line);
              keys.push({ id: nextId++, line, source });
            }
            render();
            refresh();
            return rejected;
          };

          const handleFiles = async (fileList) => {
            const rejected = [];
            for (const file of fileList) {
              const result = addLines((await file.text()).split(/\r?\n/), file.name);
              rejected.push(...result);
            }
            showResult(rejected);
          };

          const addFromPaste = () => {
            const rejected = addLines(pasteArea.value.split(/\r?\n/), "pasted");
            if (!rejected.length) pasteArea.value = "";
            showResult(rejected);
          };

          addBtn.addEventListener("click", addFromPaste);
          pasteArea.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              addFromPaste();
            }
          });

          fileInput.addEventListener("change", () => {
            handleFiles([...fileInput.files]);
            fileInput.value = "";
          });

          const dragDepth = { n: 0 };
          const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes("Files");
          for (const target of [dropZone, wrap]) {
            target.addEventListener("dragenter", (event) => {
              if (!hasFiles(event)) return;
              event.preventDefault();
              dragDepth.n++;
              dropZone.classList.add("dragging");
            });
            target.addEventListener("dragover", (event) => {
              if (!hasFiles(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            });
            target.addEventListener("dragleave", (event) => {
              if (!hasFiles(event)) return;
              dragDepth.n = Math.max(0, dragDepth.n - 1);
              if (!dragDepth.n) dropZone.classList.remove("dragging");
            });
            target.addEventListener("drop", (event) => {
              if (!hasFiles(event)) return;
              event.preventDefault();
              dragDepth.n = 0;
              dropZone.classList.remove("dragging");
              handleFiles([...event.dataTransfer.files]);
            });
          }

          render();
          return { wrap, errorEl, getValue: () => keys.map((k) => k.line).join("\n") };
        },
      },
    ],
    validate: (v) => {
      const lines = (v.keys || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return [{ message: "Add at least one public key: paste a line, or drop or choose a .pub file.", key: "keys" }];
      return [];
    },
    build: (v) => {
      const lines = [...new Set((v.keys || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
      // tmpfiles' base64 argument must be one token, so the whole
      // authorized_keys file (trailing newline included) is encoded as a
      // single base64 string. `f~` creates the file with the decoded
      // content if absent; systemd-tmpfiles creates the parent .ssh dir
      // and applies the correct SELinux label at first boot. Removing the
      // drop-in is how you retire a key for good (see the page copy).
      const b64 = (text) => {
        const bytes = new TextEncoder().encode(text);
        let bin = "";
        for (const b of bytes) bin += String.fromCharCode(b);
        return btoa(bin);
      };
      const payload = b64(lines.join("\n") + "\n");
      const content = `f~ /root/.ssh/authorized_keys 600 root root - ${payload}`;
      return {
        files: [{
          name: "root-ssh.tmpfiles.conf",
          dest: "etc/tmpfiles.d/root-ssh.conf",
          mode: "0644",
          // On a running system `f~` is create-if-absent, so tmpfiles alone
          // would add nothing where authorized_keys already exists. Append
          // the keys directly (skipping ones already present) and relabel;
          // the drop-in still ships so the keys survive a future reinstall.
          afterLive: [
            "sudo install -d -m 0700 /root/.ssh",
            `tmp_keys="$(mktemp)"; printf %s ${payload} | base64 -d > "$tmp_keys"`,
            'sudo sh -c \'umask 077; touch /root/.ssh/authorized_keys; while IFS= read -r k; do [ -n "$k" ] || continue; grep -qxF "$k" /root/.ssh/authorized_keys || printf "%s\\n" "$k" >> /root/.ssh/authorized_keys; done\' < "$tmp_keys"',
            'rm -f "$tmp_keys"',
            "sudo restorecon -RF /root/.ssh 2>/dev/null || true",
          ],
          content: [
            "# Authorize SSH keys at first boot: systemd-tmpfiles decodes the",
            "# base64 payload into /root/.ssh/authorized_keys (mode 600), with",
            "# the correct SELinux label. To retire these keys for good, delete",
            "# this file and /root/.ssh/authorized_keys.",
            content,
          ],
        }],
      };
    },
  };
};
