// Package convert makes the light copy of a song or a video with ffmpeg (docs/PROTOCOL.md 4.8). ffmpeg reads files that
// members were sent by anyone, so it runs boxed in: with no environment (the settings hold secrets), and allowed by the
// kernel (Landlock) only to read the system's programs and libraries, to write in one empty folder and to open TCP
// connections to one port of this machine, where the file is served to it. It cannot see the database, the keys or any
// other file.
package convert

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Command is the hidden command of the vault program that boxes itself in and becomes ffmpeg.
const Command = "convert"

// What a light copy is: the same figures as in the browser (web/src/features/light/rules.ts).
const (
	musicRate    = "96k"
	videoRate    = "800k"
	videoMax     = "1200k"
	shortSide    = 480
	maxFrameRate = "30"
	coverSide    = 320
)

// maxTime is the longest a single file may take: a long film, on one slow core.
const maxTime = 12 * time.Hour

// ErrRefused: ffmpeg could not make a copy of this file, or it would be bigger than allowed.
var ErrRefused = errors.New("this file cannot be converted")

// Converter runs ffmpeg.
type Converter struct {
	FFmpeg string // path of the ffmpeg program
	Self   string // path of the vault program (its "convert" command)
}

// Job is one file to convert.
type Job struct {
	Video   bool
	Port    int    // the port of 127.0.0.1 where the file is served...
	Path    string // ...and its address there
	Dir     string // an empty folder of its own
	MaxSize int64  // the copy may not be bigger
}

// sources are the only kinds of file ffmpeg may open: real recordings, never a list that names other files or addresses.
const sources = "mov,mp4,m4a,3gp,3g2,mj2,mp3,flac,ogg,wav,w64,aiff,aac,matroska,webm,avi,asf,mpegts,mpeg"

func (j Job) args(cover bool) []string {
	in := []string{"-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "1", "-filter_threads", "1",
		"-protocol_whitelist", "http,tcp", "-format_whitelist", sources,
		"-i", "http://127.0.0.1:" + strconv.Itoa(j.Port) + j.Path}
	sound := []string{"-c:a", "aac", "-b:a", musicRate,
		"-af", "aformat=channel_layouts=mono|stereo:sample_rates=48000|44100|32000|24000|22050|16000"}
	var out []string
	if j.Video {
		side := strconv.Itoa(shortSide)
		out = append([]string{"-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
			"-vf", "scale='if(gt(iw,ih),-2,trunc(min(" + side + ",iw)/2)*2)':'if(gt(iw,ih),trunc(min(" + side + ",ih)/2)*2,-2)',format=yuv420p",
			"-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-b:v", videoRate, "-maxrate", videoMax, "-bufsize", "2400k",
			"-fpsmax", maxFrameRate}, sound...)
	} else {
		out = append([]string{"-map", "0:a:0", "-map_chapters", "-1"}, sound...)
		if cover {
			side := strconv.Itoa(coverSide)
			out = append(out, "-map", "0:v:0?", "-c:v", "mjpeg", "-q:v", "5", "-disposition:v:0", "attached_pic",
				"-vf", "scale='min("+side+",iw)':'min("+side+",ih)':force_original_aspect_ratio=decrease,format=yuvj420p")
		}
	}
	return append(append(in, out...), "-threads", "1", "-movflags", "+faststart", "-f", "mp4", j.output())
}

func (j Job) output() string { return filepath.Join(j.Dir, "light.mp4") }

// Run makes the light copy and returns the path of the result, in j.Dir. ErrRefused when this file has none to give.
func (c *Converter) Run(ctx context.Context, j Job) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, maxTime)
	defer cancel()
	err := c.run(ctx, j, true)
	if errors.Is(err, ErrRefused) && !j.Video && ctx.Err() == nil {
		err = c.run(ctx, j, false) // a cover that cannot be read must not cost the song
	}
	if err != nil {
		return "", err
	}
	fi, err := os.Stat(j.output())
	if err != nil || fi.Size() == 0 || fi.Size() > j.MaxSize {
		return "", fmt.Errorf("%w: empty or not smaller", ErrRefused)
	}
	return j.output(), nil
}

func (c *Converter) run(ctx context.Context, j Job, cover bool) error {
	_ = os.Remove(j.output())
	args := append([]string{Command, c.FFmpeg, j.Dir, strconv.Itoa(j.Port), strconv.FormatInt(j.MaxSize, 10)}, j.args(cover)...)
	cmd := exec.CommandContext(ctx, c.Self, args...)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LC_ALL=C"}
	cmd.Dir = j.Dir
	var said bytes.Buffer
	cmd.Stderr = &limited{b: &said, left: 2000}
	cmd.WaitDelay = 5 * time.Second
	err := cmd.Run()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if exit.ExitCode() == boxFailed {
			return fmt.Errorf("box ffmpeg in: %s", strings.TrimSpace(said.String()))
		}
		return fmt.Errorf("%w: %s", ErrRefused, exit.ProcessState)
	}
	return err
}

// limited keeps the first bytes and drops the rest.
type limited struct {
	b    *bytes.Buffer
	left int
}

func (l *limited) Write(p []byte) (int, error) {
	n := min(len(p), l.left)
	l.b.Write(p[:n])
	l.left -= n
	return len(p), nil
}
