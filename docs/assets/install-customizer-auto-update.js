// Automatic OS updates scenario factory for the installation customizer.
//
// Loads BEFORE the page's CUSTOMIZER_SPEC script (install-customizer.js
// loads after it, which is too late for spec-time factories).
//
// Automatic OS updates are OFF by default: the image ships the upstream
// bootc-fetch-apply-updates timer disabled and this scenario emits nothing
// unless enabled. When enabled it writes two drop-ins that put updates in a
// quiet maintenance window and refuse unattended updates without rollback
// protection, and enables the timer on the installed system.
//
// config: { id?, title?, description? }.
window.customizerAutoUpdate = function (config) {
  config = config || {};
  return {
    id: config.id || "auto-update",
    title: config.title || "Automatic OS updates",
    description: config.description ||
      "By default you update manually with <code>sudo bootc upgrade --apply</code> when you choose. Enable this to apply new image builds automatically inside a quiet maintenance window; the system reboots when an update lands, and greenboot rolls back automatically if the update turns out broken. The update service is gated on greenboot being present, so updates never apply unattended without rollback protection.",
    fields: [
      {
        key: "cadence", label: "Check for updates", type: "select",
        options: [
          { value: "daily", label: "Daily (recommended)" },
          { value: "weekly", label: "Weekly (Mondays)" },
        ],
        value: "daily",
      },
      {
        key: "time", label: "Quiet window start (local time)", type: "time", value: "04:30",
        hint: "Updates apply at this time, plus a random delay of up to 15 minutes. A missed window runs shortly after the next boot.",
      },
    ],
    build: (v) => {
      const prefix = v.cadence === "weekly" ? "Mon " : "";
      return {
        files: [
          {
            name: "auto-update.timer.conf",
            dest: "etc/systemd/system/bootc-fetch-apply-updates.timer.d/20-auto-update.conf",
            mode: "0644",
            content: [
              "# Quiet maintenance window for automatic bootc updates.",
              "# Empty assignments reset the upstream timer's list entries.",
              "[Timer]",
              "OnBootSec=",
              "OnUnitInactiveSec=",
              `OnCalendar=${prefix}*-*-* ${v.time}:00`,
              "RandomizedDelaySec=15m",
              "Persistent=true",
            ],
          },
          {
            name: "auto-update.service.conf",
            dest: "etc/systemd/system/bootc-fetch-apply-updates.service.d/20-auto-update.conf",
            mode: "0644",
            after: 'sudo mkdir -p "$DEPLOY/etc/systemd/system/timers.target.wants" && sudo ln -sfn /usr/lib/systemd/system/bootc-fetch-apply-updates.timer "$DEPLOY/etc/systemd/system/timers.target.wants/bootc-fetch-apply-updates.timer"',
            // On a running host, plain `systemctl enable` is available and
            // correct; the offline symlink trick only exists because the
            // fresh-install script cannot run systemctl against a mounted
            // deployment.
            afterLive: "sudo systemctl enable bootc-fetch-apply-updates.timer",
            content: [
              "# Only apply updates unattended while greenboot rollback protection",
              "# is part of the image; if the host switches to an image without",
              "# greenboot this service stops running until protection exists again.",
              "[Unit]",
              "ConditionPathExists=/usr/libexec/greenboot/greenboot",
            ],
          },
        ],
      };
    },
  };
};
