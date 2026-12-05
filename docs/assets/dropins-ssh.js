// SSH keys scenario factory for the drop-in generators.
//
// Loads BEFORE the page's DROPIN_SPEC script (dropins.js loads after it,
// which is too late for spec-time factories).
//
// Writes root's authorized_keys into the installed system. The image's
// first-boot service copies root's authorized_keys to the `core` user when
// core has none, so the keys authorize both accounts. Paste key lines, pick
// .pub files, or both; duplicates are merged away.
//
// config: { id?, title?, description? }.
window.dropinSshKeys = function (config) {
  config = config || {};
  const KEY_LINE = "(?:(?:ssh|ecdsa)-[a-z0-9-]+\\s+[A-Za-z0-9+/]+={0,2}(?:\\s+\\S+)?)";
  return {
    id: config.id || "ssh-keys",
    title: config.title || "SSH keys for headless login",
    description: config.description ||
      "Authorize your SSH public key(s) before first boot, so you can sign in over SSH without the console. Paste the contents of your <code>.pub</code> files (one key per line) and/or choose the files; listing the same key both ways is fine. The keys are written to root's <code>authorized_keys</code>, and first boot copies them to the <code>core</code> user, so they work for either account.",
    fields: [
      {
        key: "pasted",
        label: "Public key lines (one per line)",
        type: "textarea",
        placeholder: "ssh-ed25519 AAAA... you@your-machine",
        required: false,
        hint: "Each line is one public key, exactly as it appears in a .pub file.",
      },
      {
        key: "uploaded",
        label: "Or choose .pub files",
        type: "files",
        accept: ".pub,text/plain",
        required: false,
        emptyHint: "No files chosen.",
      },
    ],
    validate: (v) => {
      const lines = `${v.pasted}\n${v.uploaded}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return ["Paste at least one public key line, or choose a .pub file."];
      const bad = lines.filter((l) => !new RegExp(`^${KEY_LINE}$`).test(l));
      if (bad.length) return [`These do not look like public keys: ${bad.map((l) => `"${l.slice(0, 40)}…"`).join(" ")} Each line must start with a key type such as ssh-ed25519 or ssh-rsa.`];
      return [];
    },
    build: (v) => {
      const lines = [...new Set(`${v.pasted}\n${v.uploaded}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
      return {
        files: [{
          name: "root-authorized_keys",
          dest: "root/.ssh/authorized_keys",
          mode: "0600",
          note: "# SSH public keys; root-only so the service can't read them:",
          after: "sudo chroot /mnt/newroot/sysroot/ostree/deploy/*/deploy/*.0 restorecon -Rv /root/.ssh",
          content: lines,
        }],
      };
    },
  };
};
