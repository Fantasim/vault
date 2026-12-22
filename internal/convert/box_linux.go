package convert

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"syscall"

	"github.com/landlock-lsm/go-landlock/landlock"
	"golang.org/x/sys/unix"
)

// boxFailed is the exit code when the box could not be made: ffmpeg was never started.
const boxFailed = 97

// Box is the "convert" command: <ffmpeg> <folder> <port> <max size> <ffmpeg arguments...>. It gives up everything it does
// not need, for good, then becomes ffmpeg. It never returns.
func Box(args []string) {
	fmt.Fprintln(os.Stderr, box(args))
	os.Exit(boxFailed)
}

func box(args []string) error {
	if len(args) < 5 {
		return errors.New("for the server's own use")
	}
	ffmpeg, dir := args[0], args[1]
	port, err := strconv.ParseUint(args[2], 10, 16)
	if err != nil {
		return err
	}
	maxSize, err := strconv.ParseUint(args[3], 10, 63)
	if err != nil {
		return err
	}
	// The least urgent work of the machine: playing and adding files come first.
	_ = unix.Setpriority(unix.PRIO_PROCESS, 0, 19)
	// Short of memory, the machine must stop this and not a server.
	_ = os.WriteFile("/proc/self/oom_score_adj", []byte("1000"), 0o644)
	for what, n := range map[int]uint64{unix.RLIMIT_FSIZE: maxSize + 1<<20, unix.RLIMIT_AS: 2 << 30, unix.RLIMIT_CORE: 0} {
		if err := unix.Setrlimit(what, &unix.Rlimit{Cur: n, Max: n}); err != nil {
			return fmt.Errorf("limit: %w", err)
		}
	}
	// V4 (Linux 6.7) is the first with rules for connections. Not "best effort": without it, no ffmpeg.
	if err := landlock.V4.Restrict(
		landlock.RODirs("/usr", "/lib", "/lib64").IgnoreIfMissing(),
		landlock.ROFiles("/etc/ld.so.cache", "/dev/null", "/dev/urandom").IgnoreIfMissing(),
		landlock.RWDirs(dir),
		landlock.ConnectTCP(uint16(port)),
	); err != nil {
		return fmt.Errorf("landlock: %w", err)
	}
	// Newer kernels also keep it from signalling the server.
	if err := landlock.V6.BestEffort().RestrictScoped(); err != nil {
		return fmt.Errorf("landlock scope: %w", err)
	}
	return syscall.Exec(ffmpeg, append([]string{"ffmpeg"}, args[4:]...), os.Environ())
}
