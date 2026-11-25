"""Run an uploaded Python algorithm only after mandatory Linux isolation.
No fallback to unrestricted Python. The supervisor has already entered a
credential-free chroot; the child receives source through a private anonymous fd.
"""
import ctypes
import errno
import os
import resource
import sys

def isolate():
    sec = ctypes.CDLL('libseccomp.so.2', use_errno=True)
    if os.getuid() != 53221:
        raise RuntimeError("runner_uid")
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    if libc.prctl(38, 1, 0, 0, 0) or libc.prctl(4, 0, 0, 0, 0):
        raise RuntimeError("process_isolation")
    if not os.path.isfile('/etc/hashcod-market-jail') or os.path.exists('/proc/self/status'):
        raise RuntimeError('jail_required')
    for key, limit in [(resource.RLIMIT_AS, 256 << 20), (resource.RLIMIT_CPU, 120),
                       (resource.RLIMIT_NOFILE, 32), (resource.RLIMIT_NPROC, 64),
                       (resource.RLIMIT_FSIZE, 0), (resource.RLIMIT_CORE, 0)]:
        resource.setrlimit(key, (limit, limit))
    sec.seccomp_init.argtypes = [ctypes.c_uint32]
    sec.seccomp_init.restype = ctypes.c_void_p
    sec.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
    sec.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    sec.seccomp_syscall_resolve_name.restype = ctypes.c_int
    sec.seccomp_load.argtypes = [ctypes.c_void_p]
    sec.seccomp_release.argtypes = [ctypes.c_void_p]
    class Compare(ctypes.Structure):
        _fields_ = [('arg', ctypes.c_uint), ('op', ctypes.c_uint),
                    ('a', ctypes.c_uint64), ('b', ctypes.c_uint64)]
    sec.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.POINTER(Compare)]
    ctx = sec.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError("seccomp_init")
    deny = 0x50000 | errno.EPERM
    try:
        names = """socket socketpair connect bind listen accept accept4 sendto sendmsg sendmmsg recvfrom recvmsg recvmmsg
        ptrace process_vm_readv process_vm_writev kill tkill rt_sigqueueinfo pidfd_open pidfd_getfd pidfd_send_signal
        mount umount2 pivot_root chroot unshare setns bpf keyctl add_key request_key perf_event_open userfaultfd
        reboot kexec_load init_module finit_module delete_module iopl ioperm fsopen fsconfig fsmount move_mount
        open_tree mount_setattr open_by_handle_at name_to_handle_at setsid setpgid setrlimit memfd_create execve execveat
        chmod fchmod fchmodat fchmodat2 chown fchown fchownat lchown setuid setgid setreuid setregid setresuid
        setresgid setfsuid setfsgid setgroups capset io_uring_setup io_uring_enter io_uring_register prctl
        fork vfork setpriority sched_setaffinity sched_setscheduler sched_setparam sched_setattr
        process_madvise process_mrelease fanotify_init mq_open msgget semget shmget
        creat truncate ftruncate unlink unlinkat rename renameat renameat2 mkdir mkdirat rmdir link linkat symlink symlinkat
        mknod mknodat openat2 fcntl ioctl setxattr lsetxattr fsetxattr removexattr lremovexattr fremovexattr""".split()
        for name in names:
            n = sec.seccomp_syscall_resolve_name(name.encode())
            if n >= 0 and sec.seccomp_rule_add(ctx, deny, n, 0):
                raise RuntimeError("seccomp_rule")
        # glibc falls back to clone for threads. Deny clone without CLONE_THREAD
        # (and disallow namespace flags even on otherwise thread-shaped calls).
        n = sec.seccomp_syscall_resolve_name(b'clone3')
        if n >= 0 and sec.seccomp_rule_add(ctx, 0x50000 | errno.ENOSYS, n, 0):
            raise RuntimeError("seccomp_clone3")
        conditions = [('clone', Compare(0, 7, 0x10000, 0)), # MASKED_EQ: no CLONE_THREAD
                      ('prlimit64', Compare(2, 1, 0, 0)),
                      ('prlimit64', Compare(0, 1, 0, 0)),
                      ('tgkill', Compare(0, 1, os.getpid(), 0)),
                      ('rt_tgsigqueueinfo', Compare(0, 1, os.getpid(), 0))]
        for syscall, arg in [('open', 1), ('openat', 2)]:
            for flag in (os.O_WRONLY, os.O_RDWR, os.O_CREAT, os.O_TRUNC, getattr(os, 'O_TMPFILE', 0) & ~getattr(os, 'O_DIRECTORY', 0)):
                if flag: conditions.append((syscall, Compare(arg, 7, flag, flag)))
        for name, comparison in conditions:
            n = sec.seccomp_syscall_resolve_name(name.encode())
            if n >= 0 and sec.seccomp_rule_add_array(ctx, deny, n, 1, ctypes.byref(comparison)):
                raise RuntimeError("seccomp_conditional")
        if sec.seccomp_load(ctx):
            raise RuntimeError("seccomp_apply")
    finally:
        sec.seccomp_release(ctx)

if __name__ == '__main__':
    try:
        fd = int(sys.argv[1])
        mode = sys.argv[2]
        if mode not in ('live', 'demo'):
            raise ValueError('invalid mode')
        isolate()
    except Exception as exc:
        print("isolation unavailable: " + str(exc), file=sys.stderr, flush=True)
        sys.exit(125)
    sys.argv = ['algorithm.py', '--mode', mode, '--interval', '1', '--tick-ms', '100']
    with os.fdopen(fd, 'rb') as file:
        source = file.read()
    import types
    module = types.ModuleType('__main__')
    module.__file__ = 'algorithm.py'
    sys.modules['__main__'] = module
    exec(compile(source, 'algorithm.py', 'exec'), module.__dict__)
