package server

import (
	"context"
	"strconv"
)

func ctx() context.Context { return context.Background() }

func itoa(n int) string { return strconv.Itoa(n) }
