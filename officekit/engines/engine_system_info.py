"""Redacted macOS system-information summary for sharing with support."""

from __future__ import annotations

import platform
import plistlib
import re
import subprocess
from collections.abc import Callable
from typing import Any

import psutil


MAX_MEMORY_BYTES = 2**70
_MACOS_VERSION = re.compile(r"^\d{1,3}(?:\.\d{1,3}){0,2}$")
_ARCHITECTURE = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")
# A marketing name ("MacBook Pro (16-inch, 2021)") or a model identifier ("Mac13,1"). Never a serial.
_MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 (),.\-]{0,63}$")
_MODEL_PROBE_TIMEOUT_SECONDS = 2


def macos_model_name(run: Callable[..., Any] = subprocess.run) -> str | None:
    """The Mac's marketing name from the device tree, else its model identifier, else None.

    Reads only the `product-name` property (Apple silicon) or `hw.model`; serial numbers and
    other identifiers in the same registry entries are never read or returned.
    """
    try:
        completed = run(
            ["/usr/sbin/ioreg", "-a", "-r", "-d", "1", "-c", "IOPlatformDevice", "-k", "product-name"],
            capture_output=True, timeout=_MODEL_PROBE_TIMEOUT_SECONDS, check=False,
        )
        if completed.returncode == 0 and completed.stdout:
            entries = plistlib.loads(completed.stdout)
            for entry in entries if isinstance(entries, list) else []:
                raw = entry.get("product-name") if isinstance(entry, dict) else None
                if isinstance(raw, bytes):
                    name = raw.split(b"\x00", 1)[0].decode("utf-8", "strict").strip()
                    if _MODEL_NAME.fullmatch(name):
                        return name
    except (OSError, subprocess.SubprocessError, ValueError, plistlib.InvalidFileException):
        pass
    try:
        completed = run(["/usr/sbin/sysctl", "-n", "hw.model"], capture_output=True, timeout=_MODEL_PROBE_TIMEOUT_SECONDS, check=False)
        name = completed.stdout.decode("utf-8", "strict").strip() if completed.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    return name if _MODEL_NAME.fullmatch(name) else None


class SystemInfoUnsupportedError(RuntimeError):
    """No verified system-information adapter exists for this platform."""


class SystemInfoUnavailableError(RuntimeError):
    """A required local system-information field could not be read safely."""


class SystemInfoService:
    def __init__(
        self,
        *,
        os_provider: Callable[[], str] = platform.system,
        version_provider: Callable[[], str] = lambda: platform.mac_ver()[0],
        architecture_provider: Callable[[], str] = platform.machine,
        logical_cpu_provider: Callable[[], int | None] = lambda: psutil.cpu_count(logical=True),
        physical_cpu_provider: Callable[[], int | None] = lambda: psutil.cpu_count(logical=False),
        memory_provider: Callable[[], Any] = psutil.virtual_memory,
        model_provider: Callable[[], str | None] = macos_model_name,
    ):
        self._os = os_provider
        self._version = version_provider
        self._architecture = architecture_provider
        self._logical_cpus = logical_cpu_provider
        self._physical_cpus = physical_cpu_provider
        self._memory = memory_provider
        self._model_provider = model_provider
        # The model never changes while the app runs, so it is read once.
        self._model_name: str | None = None
        self._model_read = False

    def snapshot(self) -> dict:
        try:
            if self._os() != "Darwin":
                raise SystemInfoUnsupportedError("System information is not supported on this platform.")
            version = self._version()
            architecture = self._architecture()
            logical_cpus = self._logical_cpus()
            memory = self._memory()
        except SystemInfoUnsupportedError:
            raise
        except Exception as error:
            raise SystemInfoUnavailableError("System information is unavailable.") from error

        if not isinstance(version, str) or not _MACOS_VERSION.fullmatch(version):
            raise SystemInfoUnavailableError("System information is unavailable.")
        if not isinstance(architecture, str) or not _ARCHITECTURE.fullmatch(architecture):
            raise SystemInfoUnavailableError("System information is unavailable.")
        if not self._valid_cpu_count(logical_cpus):
            raise SystemInfoUnavailableError("System information is unavailable.")
        total_memory = getattr(memory, "total", None)
        if (
            isinstance(total_memory, bool)
            or not isinstance(total_memory, int)
            or not 0 < total_memory <= MAX_MEMORY_BYTES
        ):
            raise SystemInfoUnavailableError("System information is unavailable.")

        physical_cpus = self._safe_physical_cpu_count(logical_cpus)
        model_name = self._safe_model_name()
        gib = round(total_memory / (1024**3), 1)
        cpu_report = (
            f"CPU cores: {physical_cpus} physical, {logical_cpus} logical"
            if physical_cpus is not None
            else f"CPU cores: {logical_cpus} logical"
        )
        model_report = f"Model: {model_name}\n" if model_name else ""
        return {
            "os_name": "macOS",
            "os_version": version,
            "architecture": architecture,
            "model_name": model_name,
            "logical_cpu_count": logical_cpus,
            "physical_cpu_count": physical_cpus,
            "memory_total_bytes": total_memory,
            "memory_total_gb": gib,
            "privacy_notice": (
                "Contains the Mac model, macOS version, architecture, CPU core counts and memory capacity only. "
                "Serial numbers, device identifiers and host/account names are excluded."
            ),
            "report_text": (
                f"{model_report}"
                f"Operating system: macOS {version}\n"
                f"Architecture: {architecture}\n"
                f"{cpu_report}\n"
                f"Memory: {gib:g} GB"
            ),
        }

    def _safe_model_name(self) -> str | None:
        if not self._model_read:
            try:
                value = self._model_provider()
            except Exception:
                value = None
            self._model_name = value if isinstance(value, str) and _MODEL_NAME.fullmatch(value) else None
            self._model_read = True
        return self._model_name

    def _safe_physical_cpu_count(self, logical_cpus: int) -> int | None:
        try:
            value = self._physical_cpus()
        except Exception:
            return None
        if self._valid_cpu_count(value) and value <= logical_cpus:
            return value
        return None

    @staticmethod
    def _valid_cpu_count(value: object) -> bool:
        return isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 1024
