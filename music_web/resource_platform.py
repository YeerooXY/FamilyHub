"""Read platform limits and shape background process and audio commands."""
import ctypes
import logging
import os
import platform
import shutil
import sys
from pathlib import Path


def transfer_limit(name="FAMILYHUB_TRANSFERS", default=4):
    try:
        return max(1, min(8, int(os.environ.get(name, default))))
    except ValueError:
        return default


def enabled(name):
    return os.environ.get(name, "1").strip().lower() not in ("0", "false", "off", "no")


def cgroup_cpu_cores(proc_cgroup="/proc/self/cgroup", root="/sys/fs/cgroup"):
    """Whole cores this process may use under systemd's CPUQuota, or None when there is no limit.
    The quota sits in the service's own cgroup, not in the root one (reading only the root file never saw it, so the
    governor believed it had every core while the service was held to one)."""
    limits = []
    try:
        for line in Path(proc_cgroup).read_text().splitlines():
            hierarchy, _, location = line.split(":", 2)
            if hierarchy != "0":
                continue
            folder = Path(root)
            for part in [""] + [part for part in location.strip("/").split("/") if part]:
                folder = folder / part if part else folder
                try:
                    quota, period = (folder / "cpu.max").read_text().split()
                except (OSError, ValueError):
                    continue
                if quota != "max":
                    limits.append(max(1, int(quota) // int(period)))
    except (OSError, ValueError, ZeroDivisionError):
        return None
    return min(limits) if limits else None


def compute_capacity():
    cores = os.cpu_count() or 1
    if hasattr(os, "sched_getaffinity"):
        cores = min(cores, len(os.sched_getaffinity(0)))
    limit = cgroup_cpu_cores()
    if limit is not None:
        cores = min(cores, limit)
    return max(0, cores - 1)


def lower_background_priority():
    if not sys.platform.startswith('linux'):
        return
    try:
        os.nice(10)
    except OSError:
        logging.getLogger('music_web.resources').debug('Could not lower background CPU priority', exc_info=True)
    libc = ctypes.CDLL(None, use_errno=True)
    ioprio_set = getattr(libc, 'ioprio_set', None)
    if ioprio_set is not None:
        result = ioprio_set(1, 0, 3 << 13)  # IOPRIO_WHO_PROCESS, current thread, IOPRIO_CLASS_IDLE
    else:
        syscall_number = {'x86_64': 251, 'aarch64': 30, 'i686': 289, 'armv7l': 314,
                          'riscv64': 30}.get(platform.machine())
        if syscall_number is None:
            return
        result = libc.syscall(ctypes.c_long(syscall_number), 1, 0, 3 << 13)
    if result != 0:
        logging.getLogger('music_web.resources').debug('Could not set idle background I/O priority (errno %d)', ctypes.get_errno())


def background_command(command, nice=10, *, idle_io=True):
    if os.name == "posix":
        if shutil.which("nice"):
            command = ["nice", "-n", str(nice), *command]
        if idle_io and shutil.which("ionice"):
            command = ["ionice", "-c", "3", "-t", *command]
    return command


def audio_command(command):
    if Path(command[0]).stem.lower() == "ffmpeg":
        command = [command[0], "-filter_threads", "1", "-filter_complex_threads", "1",
                   "-threads", "1", *command[1:-1], "-threads", "1", command[-1]]
    if hasattr(os, "sched_getaffinity") and shutil.which("taskset"):
        cores = sorted(os.sched_getaffinity(0))[:-1]
        if cores:
            command = ["taskset", "-c", ",".join(map(str, cores)), *command]
    return command


def runtime_capacity(rss_only=False):
    if rss_only:
        try:
            return int(Path("/proc/self/statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE") >> 20
        except (OSError, ValueError, IndexError):
            return "unknown"
    values = {"affinity": len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count()}
    for key, path in {"cpu_quota": "/sys/fs/cgroup/cpu.max", "memory_limit": "/sys/fs/cgroup/memory.max",
                      "host_memory": "/proc/meminfo"}.items():
        try:
            values[key] = "_".join(Path(path).read_text().splitlines()[0].split())
        except (OSError, IndexError):
            values[key] = "unknown"
    return values
