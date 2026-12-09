package kernel

import (
	"io"
	"os"
)

// Input is a legitimate use of os: standard input.
func Input() io.Reader { return os.Stdin }

// Spawn starts a process: forbidden for the kernel.
func Spawn() { os.StartProcess("/bin/true", nil, &os.ProcAttr{}) }
