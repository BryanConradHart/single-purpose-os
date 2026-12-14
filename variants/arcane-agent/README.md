# Single-Purpose OS (Arcane Agent)

This image turns a homelab server into an [Arcane](https://github.com/getarcaneapp/arcane) agent host. The agent connects outbound to Arcane Manager, so the host does not need an inbound agent port. The Podman socket gives the manager control over containers on this host; use a trusted Arcane Manager and protect its credentials.

The agent also mounts the host system D-Bus socket to control rootful systemd services, and shares the writable `/etc/containers/systemd` directory where Podman installs Quadlets.

The image supports both **rootful and rootless** projects. The agent runs against the rootful Podman socket, and the image also enables lingering for the `core` user so its rootless Podman (user manager, `podman.socket`, and a subuid/subgid range) runs at boot; the agent mounts that rootless socket too, so Arcane Manager can deploy and manage rootless projects headlessly with no login.

Image: `ghcr.io/bryanconradhart/single-purpose-os-arcane-agent`

## Install

Use the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-agent.html): the paved path onto this image. It generates the install script and files that carry your host-specific configuration, and it supports both fresh bare-metal installs and `bootc switch` onto a machine already running any bootc image. The agent cannot connect without the Manager URL and an enrollment token, so customization is required — see [Customization](#customization).

## Customization

In Arcane Manager, add a remote (Edge) environment and generate the agent configuration. The [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-agent.html) builds the files — the Manager URL and your token go in a root-only env file at `/etc/arcane/agent.env`, and the customizer also covers giving the agent more time or memory before it restarts. Once `/etc/arcane/agent.env` exists, the agent starts on boot.

To customize beyond the customizer's scenarios, write drop-ins by hand following the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins) — merge rules, list resets, and env-file handling are covered there. Never copy the whole shipped unit into `/etc` to edit it: the copy blocks all future updates to the service.

If you would rather the customization live in the image itself, so every host is configured identically and nothing is reapplied per machine, build your own image on top of this one and bake it in; see [Customizing by extending an image](../../README.md#customizing-by-extending-an-image). That is the better choice when you have a registry you control.

To change the configuration later, regenerate the bundle and run its `apply.sh` again; it backs up any file it replaces (timestamped `.bak`) and keeps anything outside the bundle untouched. Keep those backups private because they contain the token. If the agent cannot connect, check the Manager URL, outbound network access, and Arcane environment configuration.

## Updates

For updating the OS image, pinning a build, automatic OS updates, and rollback, see [Updates](../../README.md#updates). The host's daily Podman auto-update timer checks the agent's `latest` image and restarts the Quadlet when an updated image is available; you can also update the environment through Arcane Manager. See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-arcane-agent) for available tags and the [Arcane agents guide](https://getarcane.app/docs/remote/agents) for agent configuration.
