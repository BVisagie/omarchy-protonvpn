# Proton VPN for Omarchy

<p align="center">
  <img src="docs/images/panel-connected.png" alt="Proton VPN panel in the Tokyo Night theme, connected to DK#68 in Copenhagen, with live traffic, Kill Switch and NetShield status, and QUICK CONNECT listing the connection, two starred favorites, and two recent places" width="32%">
  <img src="docs/images/panel-settings.png" alt="Proton VPN panel in the Matte Black theme, connected to DK#68, with SETTINGS open: NetShield, seven switches in two columns, and the Proton VPN CLI version marked up to date with a Check button" width="32%">
  <img src="docs/images/panel-city.png" alt="Proton VPN panel in the InkyPinky theme, disconnected, with City mode set to Santo Domingo in the Dominican Republic and a Connect to Santo Domingo · Dominican Republic button" width="32%">
</p>

A bar widget and keyboard-driven panel for Omarchy 4.5 or later that controls Proton VPN through Proton's official Linux CLI, `protonvpn`. Every connection and setting change goes through that CLI. The plugin does not reimplement Proton protocols, call Proton's private APIs, or handle your credentials.

## What it does

- Connects to the fastest server, or by country, city, server ID, Secure Core, P2P, Tor, or a random server, and switches servers in place. **QUICK CONNECT** keeps your favorites and recent places one click away.
- Shows connection time, live traffic, and what protects you: Kill Switch, NetShield, and Secure Core.
- Changes every setting `protonvpn config` exposes, including Kill Switch while connected, after asking first.
- Warns when Kill Switch blocks traffic after a drop, when nothing comes back through the tunnel, and when IPv4, IPv6, or DNS leaves outside it.
- Notifies you when the VPN drops, and can reconnect, connect when you log in, or connect on Wi-Fi networks you have not trusted.
- Installs the CLI and signs you in through Omarchy's own terminal windows.
- Shows the CLI version, tells you once when a newer one is out, and offers Omarchy's system update.
- Follows your Omarchy theme and language, and works entirely from the keyboard.

## What you need

- Omarchy 4.5 or later.
- The official Proton VPN CLI, `proton-vpn-cli` 1.1.1 or later. The panel offers to install it and sign you in.
- NetworkManager, Python 3 at `/usr/bin/python3`, `which`, and `wl-clipboard`, all normally present on Omarchy.

## Install

Omarchy plugins run unsandboxed with your user privileges. Review the repository before enabling it.

Choose **Setup → Plugins → Add Plugin** in the Omarchy menu and enter `https://github.com/BVisagie/omarchy-protonvpn.git`, or run:

```sh
omarchy plugin add https://github.com/BVisagie/omarchy-protonvpn.git
```

Update it with `omarchy plugin update io.github.BVisagie.protonvpn`. [docs/install.md](docs/install.md) covers each step, installing the CLI and signing in, choosing a bar section, and removing the plugin.

## Privacy

The plugin runs a fixed set of local commands, never builds a shell command from your input, never runs anything as root, and never sees your Proton credentials. Its only network requests of its own ask your Arch mirrors for CLI updates, when you press **Check** or on a schedule you opt into. [docs/privacy.md](docs/privacy.md) lists everything it reads, stores, and runs.

## Documentation

- [Install, update, and remove](docs/install.md)
- [Using the panel](docs/usage.md): keys, CONNECT, QUICK CONNECT, SETTINGS, CLI updates, languages, widget settings, and IPC keybindings
- [Privacy](docs/privacy.md): what the plugin reads, stores, and runs
- [Troubleshooting](docs/troubleshooting.md): fixes for common failures, and known limitations
- [Development](docs/development.md): how the plugin is built, its checks, and the [release checklist](docs/release-checklist.md)
- [Security](SECURITY.md) and [Changelog](CHANGELOG.md)

## License

MIT. See [LICENSE](LICENSE).
