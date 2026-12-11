package store

import "testing"

func TestChunkMaths(t *testing.T) {
	for _, size := range []int64{0, 1, ChunkSize - 1, ChunkSize, ChunkSize + 1, 3 * ChunkSize, 5<<20 + 7, MaxFile} {
		n := ChunkCount(size)
		var sum int64
		for i := 0; i < n; i++ {
			c := ChunkSizeCT(size, n, i)
			if c < ChunkOver || c > ChunkSize+ChunkOver {
				t.Fatalf("size %d chunk %d: %d out of range", size, i, c)
			}
			sum += c
		}
		if sum != SizeCT(size, n) {
			t.Fatalf("size %d: chunks add up to %d, SizeCT says %d", size, sum, SizeCT(size, n))
		}
	}
	if ChunkCount(0) != 1 || ChunkCount(ChunkSize) != 1 || ChunkCount(ChunkSize+1) != 2 || ChunkCount(MaxFile) != 5120 {
		t.Fatal("ChunkCount")
	}
}
