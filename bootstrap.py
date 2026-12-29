"""Frozen-app entry point (PyInstaller). Starts the server and opens the browser."""
import sys
from server import main

if __name__ == "__main__":
    if "--open" not in sys.argv:
        sys.argv += ["8787", "--open"]
    main()
