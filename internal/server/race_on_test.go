//go:build race

package server

// raceSlow is how much longer timing limits are given under the race detector, which slows this code about tenfold.
const raceSlow = 6
