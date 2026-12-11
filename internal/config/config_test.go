package config

import (
	"os"
	"strings"
	"testing"
)

// set clears every VAULT_ variable, then sets the given ones for the test.
func set(t *testing.T, kv map[string]string) {
	t.Helper()
	for _, e := range os.Environ() {
		if k, _, _ := strings.Cut(e, "="); strings.HasPrefix(k, "VAULT_") {
			t.Setenv(k, "")
		}
	}
	for k, v := range kv {
		t.Setenv(k, v)
	}
}

const goodSecret = "0123456789abcdef0123456789abcdef0123"

func TestDefaults(t *testing.T) {
	set(t, map[string]string{"VAULT_SECRET": goodSecret})
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Addr != "127.0.0.1:8091" || c.DataDir != "./data" || c.DevMode || c.TrustedProxy {
		t.Fatalf("defaults: %+v", c)
	}
	if c.Storage != "dir:./data/files" {
		t.Fatalf("storage default: %q", c.Storage)
	}
	if c.MaxTotalBytes != 4_500_000_000_000 || c.BoxKind != "BX21" || c.BoxTotalBytes != 5_000_000_000_000 || c.BoxPriceMonth != 10.90 {
		t.Fatalf("box defaults: %+v", c)
	}
	if c.BackupKey != nil {
		t.Fatal("no backup key by default")
	}
}

func TestValidation(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		want string // substring of the error; "" = valid
	}{
		{"ok dir", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "dir:/tmp/x"}, ""},
		{"short secret", map[string]string{"VAULT_SECRET": "short"}, "VAULT_SECRET"},
		{"no secret", map[string]string{}, "VAULT_SECRET"},
		{"bad storage scheme", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "s3://x"}, "must start with dir: or sftp://"},
		{"empty dir path", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "dir:"}, "needs a path"},
		{"sftp ok", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "sftp://u1@u1.your-storagebox.de:23/vault", "VAULT_SFTP_KEY": "/k", "VAULT_SFTP_KNOWN_HOSTS": "/kh"}, ""},
		{"sftp needs a user", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "sftp://host/x", "VAULT_SFTP_KEY": "/k", "VAULT_SFTP_KNOWN_HOSTS": "/kh"}, "sftp://user@host"},
		{"sftp needs a key", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "sftp://u@h/x", "VAULT_SFTP_KNOWN_HOSTS": "/kh"}, "VAULT_SFTP_KEY"},
		{"sftp needs known_hosts", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_STORAGE": "sftp://u@h/x", "VAULT_SFTP_KEY": "/k"}, "VAULT_SFTP_KNOWN_HOSTS"},
		{"bad backup key", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_BACKUP_KEY": "tooshort"}, "VAULT_BACKUP_KEY"},
		{"negative cap", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_MAX_TOTAL_GB": "-1"}, "VAULT_MAX_TOTAL_GB"},
		{"several problems", map[string]string{"VAULT_STORAGE": "nope"}, "VAULT_SECRET"},
		{"web folder outside dev mode", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_WEB_DIR": "/tmp/app"}, "VAULT_WEB_DIR"},
		{"web folder in dev mode", map[string]string{"VAULT_SECRET": goodSecret, "VAULT_WEB_DIR": "/tmp/app", "VAULT_DEV_MODE": "true"}, ""},
	}
	for _, c := range cases {
		set(t, c.env)
		_, err := Load()
		switch {
		case c.want == "" && err != nil:
			t.Errorf("%s: unexpected error %v", c.name, err)
		case c.want != "" && (err == nil || !strings.Contains(err.Error(), c.want)):
			t.Errorf("%s: error %v, want it to mention %q", c.name, err, c.want)
		}
	}
	// All the problems are reported at once, so one run of the server fixes them all.
	set(t, map[string]string{"VAULT_STORAGE": "nope"})
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "VAULT_SECRET") || !strings.Contains(err.Error(), "VAULT_STORAGE") {
		t.Fatalf("both problems expected: %v", err)
	}
}

func TestBackupKeyFormats(t *testing.T) {
	hex := strings.Repeat("ab", 32)
	for name, v := range map[string]string{
		"hex":        hex,
		"std":        "q83vq83vq83vq83vq83vq83vq83vq83vq83vq83vq80=",
		"rawurl":     "q83vq83vq83vq83vq83vq83vq83vq83vq83vq83vq80",
		"whitespace": "  " + hex + "\n",
	} {
		set(t, map[string]string{"VAULT_SECRET": goodSecret, "VAULT_BACKUP_KEY": v})
		c, err := Load()
		if err != nil || len(c.BackupKey) != 32 {
			t.Errorf("%s: %v %d", name, err, len(c.BackupKey))
		}
	}
}

func TestValuesAreRead(t *testing.T) {
	set(t, map[string]string{
		"VAULT_SECRET": goodSecret, "VAULT_ADDR": "0.0.0.0:9", "VAULT_DATA_DIR": "/d", "VAULT_PUBLIC_HOST": "files.example",
		"VAULT_DEV_MODE": "true", "VAULT_TRUSTED_PROXY": "1", "VAULT_MAX_TOTAL_GB": "1.5",
		"VAULT_BOX_KIND": "BX31", "VAULT_BOX_TOTAL_GB": "10000", "VAULT_BOX_PRICE_MONTH": "20.8",
	})
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Addr != "0.0.0.0:9" || c.DataDir != "/d" || c.PublicHost != "files.example" || !c.DevMode || !c.TrustedProxy ||
		c.MaxTotalBytes != 1_500_000_000 || c.BoxKind != "BX31" || c.BoxTotalBytes != 10_000_000_000_000 || c.BoxPriceMonth != 20.8 || c.Storage != "dir:/d/files" {
		t.Fatalf("%+v", c)
	}
	cli := LoadForCLI()
	if cli.DataDir != "/d" || cli.PublicHost != "files.example" {
		t.Fatalf("cli: %+v", cli)
	}
}
