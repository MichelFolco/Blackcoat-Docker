# Blackcoat

A self-hosted web app for your music library: browse, play, edit genres, build playlists and download new music.
The Docker setup runs Blackcoat, [Navidrome](https://www.navidrome.org/) and [AudioMuse-AI](https://github.com/NeptuneHub/AudioMuse-AI) together.

## Requirements

- Windows with [Docker Desktop](https://www.docker.com/products/docker-desktop/), running.
- Three folders: music library, downloads and backups.

## Install
Docker
Confirm virtualization and WSL 2 support (Docker Desktop on Windows relies on WSL 2).
Download the installer from Docker Desktop (x86_64 or Arm).
Run the installer, follow the prompts (restart Windows if requested), then launch Docker Desktop from the Start menu and accept the agreement.   

Blackcoat
1. Download this repository (**Code > Download ZIP**, then extract) or clone it.
2. Double-click `Blackcoat-Docker.bat`.
3. Choose the three folders when asked.

The first start may take several minutes. The browser then opens Blackcoat; if the page does not load yet, wait and refresh.
The launcher saves your choices and generated passwords in `.env`. Settings, the Beets files and the Navidrome account are set up automatically.

## Addresses

| Service   | Address               | Login                                              |
| --------- | --------------------- | -------------------------------------------------- |
| Blackcoat | http://localhost:8006 | None                                               |
| Navidrome | http://localhost:4533 | `admin`, password `NAVIDROME_ADMIN_PASSWORD` in `.env` |
| AudioMuse | http://localhost:8001 | None                                               |

> **Warning:** Blackcoat and AudioMuse have no login. Use them on your home network only and do not forward these ports to the internet.

## Daily use

- **Start or update:** double-click `Blackcoat-Docker.bat`. To update, replace the program files (or `git pull`) first.
- **Stop:** run `docker compose down` in this folder.
- **Change a folder:** edit `.env`, then run the launcher again.

## Your data

`data/` and `.env` hold your settings, databases and passwords. Back them up together while the containers are stopped, and never commit them.

Beets can move files and rewrite tags. Keep a copy of your library before using it.

## Troubleshooting

Run `docker compose ps` to see the containers, and `docker compose logs --tail 100` to see recent errors.
