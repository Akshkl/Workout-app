"""Start the backend and a free Cloudflare Tunnel so the phone app can reach it.

    python serve.py              # API on localhost:8000 + public HTTPS tunnel
    python serve.py --no-tunnel  # API only (for use on this computer)

Prints a link (and QR code) that opens the hosted app already connected to this server.
Works on Windows, macOS and Linux. Needs `cloudflared` installed for the tunnel:
https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
TUNNEL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
GITHUB_RE = re.compile(r"github\.com[:/]([^/]+)/([^/.]+?)(?:\.git)?/?$")


def load_env_file(path: Path) -> None:
    """Minimal .env loader: KEY=VALUE lines, # comments. Existing environment variables win."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def detect_app_url() -> str:
    """https://<owner>.github.io/<repo>/ from the git remote, unless APP_URL is set."""
    if os.environ.get("APP_URL"):
        return os.environ["APP_URL"]
    try:
        remote = subprocess.run(
            ["git", "remote", "get-url", "origin"], cwd=HERE, capture_output=True, text=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""
    m = GITHUB_RE.search(remote)
    return f"https://{m.group(1).lower()}.github.io/{m.group(2)}/" if m else ""


def app_link(app_url: str, server_url: str) -> str:
    return f"{app_url}?server={urllib.parse.quote(server_url, safe='')}"


def print_qr(text: str) -> None:
    try:
        import qrcode
    except ImportError:
        print("  (pip install qrcode to show a QR code here)")
        return
    qr = qrcode.QRCode(border=1)
    qr.add_data(text)
    qr.print_ascii(invert=True)


def wait_for_api(port: int, timeout: float = 30) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:
                return r.status == 200
        except OSError:
            time.sleep(0.5)
    return False


def check_model(port: int) -> None:
    import json

    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=10) as r:
        llm = json.load(r)["llm"]
    if not llm["reachable"]:
        print("  ⚠  Local model server not reachable. Start Ollama (or your LLM server) for the coach to work.")
    elif not llm["model_available"]:
        print(f"  ⚠  Model '{llm['model']}' not found. Run: ollama pull {llm['model']}")
    else:
        print(f"  ✓ Coach model ready: {llm['model']}")


def start_tunnel(port: int, on_url) -> subprocess.Popen | None:
    exe = os.environ.get("CLOUDFLARED") or shutil.which("cloudflared")
    if not exe:
        print(
            "\n  ⚠  cloudflared is not installed, so your phone can't reach this server yet.\n"
            "     Install it (free, no account needed), then run this again:\n"
            "       Windows: winget install --id Cloudflare.cloudflared\n"
            "       macOS:   brew install cloudflared\n"
            "       Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/\n"
        )
        return None
    proc = subprocess.Popen(
        [exe, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )

    def read() -> None:
        found = False
        for line in proc.stderr:
            m = TUNNEL_RE.search(line)
            if m and not found:
                found = True
                on_url(m.group(0))

    threading.Thread(target=read, daemon=True).start()
    return proc


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-tunnel", action="store_true", help="don't start a Cloudflare Tunnel")
    args = parser.parse_args()

    load_env_file(HERE / ".env")
    api = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(args.port)],
        cwd=HERE,
    )
    procs = [api]
    try:
        if not wait_for_api(args.port):
            print("  ✗ The API did not start; see the errors above.")
            return
        print(f"\n  ✓ API running at http://localhost:{args.port}")
        check_model(args.port)
        if not os.environ.get("SIGNUP_CODE"):
            print("  ℹ  Sign-up is limited to the first account. Set SIGNUP_CODE in backend/.env to add more users.")

        if not args.no_tunnel:
            app_url = detect_app_url()

            def on_url(url: str) -> None:
                print(f"\n  ✓ Public server URL: {url}")
                if app_url:
                    link = app_link(app_url, url)
                    print("\n  Open this on your phone (or scan the QR code):\n")
                    print(f"    {link}\n")
                    print_qr(link)
                else:
                    print("  Open the app and paste the server URL above on the Connect screen.")
                print("  The URL changes each time you restart this script. Ctrl+C to stop.\n")

            print("  … starting Cloudflare Tunnel")
            tunnel = start_tunnel(args.port, on_url)
            if tunnel:
                procs.append(tunnel)
        api.wait()
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            if p.poll() is None:
                p.terminate()
        for p in procs:
            try:
                p.wait(timeout=10)
            except subprocess.TimeoutExpired:
                p.kill()


if __name__ == "__main__":
    main()
