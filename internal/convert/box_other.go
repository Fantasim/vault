//go:build !linux

package convert

import (
	"fmt"
	"os"
)

const boxFailed = 97

// Box needs Landlock, which only Linux has.
func Box([]string) {
	fmt.Fprintln(os.Stderr, "only on Linux")
	os.Exit(boxFailed)
}
