# Installing on Linux

x64 and arm64 distributions supported by NAPS2 (Debian/Ubuntu, Fedora/RHEL, and others via Flatpak). NAPS2 offers the **SANE** and **eSCL** drivers on Linux.

> Status: implemented and covered by CI on Linux with the NAPS2 simulator. It has not been verified with a physical scanner on Linux yet. Please report your results.

## 1. SANE and NAPS2

```bash
# Debian/Ubuntu
sudo apt install sane-utils
sudo apt install ./naps2-*-linux-x64.deb       # from https://www.naps2.com/download

# Fedora
sudo dnf install sane-backends
sudo dnf install ./naps2-*-linux-x64.rpm

# Flatpak (any distribution)
flatpak install flathub com.naps2.Naps2
```

ScanBridge finds `naps2` on the `PATH` (deb/rpm) and falls back to `flatpak run com.naps2.Naps2 console`.

Check that SANE sees your scanner. If `scanimage -L` is empty, add your user to the `scanner` (or `lp`) group and log in again.

```bash
scanimage -L
naps2 console --listdevices --driver sane
```

## 2. ScanBridge agent

```bash
install -m 755 scanbridge-agent-linux-x64 ~/.local/bin/scanbridge-agent
scanbridge-agent doctor
scanbridge-agent start
```

**Start at login** (systemd user unit):

```bash
mkdir -p ~/.config/systemd/user
cp agent/service/scanbridge-agent.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now scanbridge-agent
journalctl --user -u scanbridge-agent -f     # pairing codes are shown here and via notify-send
```

Configuration: `$XDG_CONFIG_HOME/scanbridge/agent.json` (default `~/.config/scanbridge/agent.json`).

## 3. PHP

```bash
sudo apt install php-cli php-mbstring php-xml composer
composer require scanbridge/scanbridge
```

For server-side scanning, the PHP user (for example `www-data`) must be in the `scanner` group, and NAPS2 must be able to write to its home or `XDG_*` directories. Alternatively, use the agent transport.

## Docker

The repository's `docker-compose.yml` runs the full test suite on Linux (`docker compose run --rm test`), with NAPS2 simulated.
`docker compose up demo` serves the demo on <http://localhost:8080>. Scanning goes through the agent on your host,
because the browser talks to the agent directly. Passing USB scanners into containers is not supported.
