// Volume mount scenario factory for the installation customizer.
//
// Loads BEFORE the page's CUSTOMIZER_SPEC script (install-customizer.js
// loads after it, which is too late for spec-time factories).
//
// Builds one repeatable scenario: "Add another mount" as many times as
// needed. Each mount is a named Podman volume on local disk or backed by an
// NFS or SMB share (for example a NAS). Remote-backed mounts emit Quadlet
// .volume files, created automatically before the service starts, so no host
// fstab entry or other post-install step is needed. Services retry when a
// remote share is unavailable. Only shares whose client
// tools are already in the base image are offered: uCore/Fedora CoreOS ships
// nfs-utils and cifs-utils, and a drop-in cannot install anything else.
// SMB credentials never go in the .volume file: mount(8) options reach the
// generated unit's ExecStart and the mount command line, so they'd show up in
// `systemctl cat`, `ps`, and `podman volume inspect`. install.sh writes them
// to a root-only file referenced with credentials= instead.
//
// config: { id, title, description, placeholder, mountPlaceholder,
// exportPlaceholder, purposes: [{ value, label, mount(name), env(name)?,
// dest? }] }.
// A purpose's dest is the container path its mount() binds; the engine uses
// it (and the general mount's path) to flag duplicate mount destinations on
// the offending field.
window.customizerVolumeMounts = function (config) {
  const purposes = config.purposes || [];
  return {
    id: config.id,
    title: config.title,
    description: config.description,
    repeat: true,
    itemLabel: "Mount",
    addLabel: "Add another mount",
    fields: [
      ...(purposes.length ? [
        { key: "purpose", label: "What is this volume for?", type: "select", options: [{ value: "", label: "General storage (choose a mount path below)" }, ...purposes.map((p) => ({ value: p.value, label: p.label }))], prefill: (value, set) => {
          const purpose = purposes.find((p) => p.value === value);
          if (!purpose) return;
          if (purpose.defaultName) set("name", purpose.defaultName);
        } },
      ] : []),
      { key: "name", label: "Volume name", placeholder: config.placeholder, pattern: "[A-Za-z0-9][A-Za-z0-9_.-]*", patternMessage: "Use a Podman volume name: letters, numbers, dots, dashes, or underscores." },
      { key: "path", label: "Container mount path", placeholder: config.mountPlaceholder || "/srv/storage", showIf: purposes.length ? { key: "purpose", equals: "" } : undefined, pattern: "/\\S*", patternMessage: "Enter an absolute path inside the container.", prefill: (value, set) => {
        const base = value.replace(/\/+$/, "").split("/").pop();
        if (base) set("name", base.replace(/[^A-Za-z0-9_.-]/g, "-"));
      } },
      { key: "backend", label: "Storage", type: "select", options: [
        { value: "local", label: "Local disk" },
        { value: "nfs", label: "NFS share (NAS)" },
        { value: "smb", label: "SMB share (Windows / TrueNAS / Synology)" },
      ] },
      { key: "server", label: "NFS server", placeholder: "192.168.1.10", showIf: { key: "backend", equals: "nfs" }, pattern: "[A-Za-z0-9._-]+", patternMessage: "Enter the server's IP address or hostname." },
      { key: "export", label: "NFS export path", placeholder: config.exportPlaceholder || ":/srv/nfs/share", showIf: { key: "backend", equals: "nfs" }, pattern: ":?/\\S*", patternMessage: "Enter the export path, with or without the leading colon." },
      { key: "options", label: "NFS mount options", value: "rw,noatime,rsize=8192,wsize=8192,tcp,timeo=14,nfsvers=4", required: false, showIf: { key: "backend", equals: "nfs" }, pattern: "[A-Za-z0-9=,.+_\\-]+", patternMessage: "Enter comma-separated mount options." },
      { key: "smbServer", label: "SMB server", placeholder: "192.168.1.10", showIf: { key: "backend", equals: "smb" }, pattern: "[A-Za-z0-9._-]+", patternMessage: "Enter the server's IP address or hostname." },
      { key: "smbShare", label: "SMB share", placeholder: config.sharePlaceholder || "media", showIf: { key: "backend", equals: "smb" }, pattern: "[^/,\\\\\\s]+", patternMessage: "Enter the share name on its own, without slashes." },
      { key: "smbUser", label: "SMB username", placeholder: "svc_arcane", showIf: { key: "backend", equals: "smb" }, hint: "An account that can read and write the share. Stored in a root-only file, never in the volume file." },
      { key: "smbPass", label: "SMB password", type: "secret", showIf: { key: "backend", equals: "smb" }, hint: "Kept out of the volume file so it can't be read back with systemctl cat, ps, or podman volume inspect." },
      { key: "smbDomain", label: "Domain or workgroup", required: false, showIf: { key: "backend", equals: "smb" }, hint: "Only needed by some Windows servers. Leave empty otherwise." },
      { key: "smbOptions", label: "SMB mount options", value: "rw,vers=3.0", required: false, showIf: { key: "backend", equals: "smb" }, pattern: "[A-Za-z0-9=,.+_\\-]+", patternMessage: "Enter comma-separated mount options.", hint: "vers=3.0 needs a SMB3-capable server; lower it if the mount fails, and avoid 1.0. Add uid= and gid= when the container runs as a non-root account." },
    ],
    validate: (groups) => {
      const problems = [];
      // Cross-group rules only. Per-group blanks (missing name, missing path
      // for general storage, missing NFS/SMB details) are caught field-level
      // by the engine before validate() runs, so an unnamed group can never
      // reach here.
      // A volume name identifies one mount, so a repeat flags every mount
      // using it.
      const names = groups.map((g) => g.name).filter(Boolean);
      const dupes = new Set();
      names.forEach((n) => { if (names.filter((m) => m === n).length > 1) dupes.add(n); });
      groups.forEach((g, i) => {
        if (dupes.has(g.name)) problems.push({ message: "Another mount uses this volume name; every mount needs a different one.", key: "name", groupIndex: i });
      });
      // A purpose (e.g. "Arcane data") is a one-of-a-kind role; flag every
      // mount that repeats one on its purpose select.
      purposes.forEach((p) => {
        if (groups.filter((g) => g.purpose === p.value).length > 1) {
          groups.forEach((g, i) => {
            if (g.purpose === p.value) problems.push({ message: `Only one volume can be ${p.article ? p.article + " " : ""}${p.label.toLowerCase()}.`, key: "purpose", groupIndex: i });
          });
        }
      });
      return problems;
    },
    build: (v) => {
      const container = [];
      const files = [];
      if (v.backend === "nfs") {
        const exportPath = v.export.startsWith(":") ? v.export : `:${v.export}`;
        files.push({
          name: `${v.name}.volume`,
          content: [
            `# ${v.name}.volume`,
            "[Volume]",
            `VolumeName=${v.name}`,
            "Driver=local",
            "Type=nfs",
            `Device=${v.server}${exportPath}`,
            `Options=${v.options || "defaults"}`,
          ],
        });
      } else if (v.backend === "smb") {
        const credPath = `/etc/containers/${v.name}.smb-credentials`;
        files.push({
          name: `${v.name}.volume`,
          content: [
            `# ${v.name}.volume`,
            "[Volume]",
            `VolumeName=${v.name}`,
            "Driver=local",
            "Type=cifs",
            `Device=//${v.smbServer}/${v.smbShare}`,
            `Options=${[v.smbOptions || "rw", `credentials=${credPath}`].join(",")}`,
          ],
        });
        // Written by install.sh with mode 0600; the share account's password
        // must not live in the .volume file, whose Options end up on the
        // generated unit's command line.
        files.push({
          name: `${v.name}.smb-credentials`,
          dest: credPath.replace(/^\/+/, ""),
          mode: "0600",
          // raw: the password is user text and must survive verbatim (no
          // ${...} substitution, which would mangle a password containing it).
          raw: true,
          content: [
            `username=${v.smbUser}`,
            `password=${v.smbPass}`,
            ...(v.smbDomain ? [`domain=${v.smbDomain}`] : []),
          ],
        });
      }
      const remote = v.backend === "nfs" || v.backend === "smb";
      const volumeReference = remote ? `${v.name}.volume` : v.name;
      const purpose = purposes.find((p) => p.value === v.purpose);
      if (purpose) {
        container.push(...purpose.mount(volumeReference));
        if (purpose.env) container.push(...purpose.env(v.name));
      } else {
        container.push(`Volume=${volumeReference}:${v.path}`);
      }
      return {
        container,
        files,
        ...(remote ? {
          unit: ["StartLimitIntervalSec=0"],
          service: [
            "Restart=always",
            "RestartSec=60s",
            "TimeoutStartSec=infinity",
          ],
        } : {}),
      };
    },
    dests: (v) => {
      const purpose = purposes.find((p) => p.value === v.purpose);
      return purpose
        ? [{ dest: purpose.dest, key: "purpose", replaceable: !!purpose.replaceable }]
        : [{ dest: v.path, key: "path" }];
    },
  };
};
