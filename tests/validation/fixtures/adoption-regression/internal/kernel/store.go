package kernel

import "database/sql"

// Open reaches a database: forbidden for the kernel.
var Open = sql.Open
