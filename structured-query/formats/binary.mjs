export default {
  id: "binary",
  shell: String.raw`
agy_binary_detect() {
  case "$2" in
    binary|elf) printf '%s\toffset\tpython3,od\n' "$2";;
    *) return 1;;
  esac
}
agy_binary_outline() {
  [ -z "\${2-}" ] || return 0
  python3 -I - "$1" <<'AGY_BINARY_OUTLINE'
import os, sys
with open(sys.argv[1], 'rb') as f:
    size = os.fstat(f.fileno()).st_size
    head = f.read(16)
    if head:
        kind = 'ELF' if head.startswith(b'\x7fELF') else 'binary'
        print('0:%d\t%d\t%s header: %s' % (len(head), len(head), kind, head.hex()))
    for start in range(len(head), size, 4096):
        length = min(4096, size - start)
        print('%d:%d\t%d\tblock' % (start, length, length))
AGY_BINARY_OUTLINE
}
agy_binary_search() {
  python3 -I - "$@" <<'AGY_BINARY_SEARCH'
import re, sys
from collections import deque
from itertools import groupby

path, pattern, regex, ignore, context, limit = sys.argv[1:]
match = re.compile(pattern if regex == '1' else re.escape(pattern), re.I if ignore == '1' else 0).search
context, limit = int(context), int(limit)

def strings(f):
    offset, start, parts = 0, 0, []
    for chunk in iter(lambda: f.read(65536), ''):
        for printable, chars in groupby(chunk, str.isprintable):
            s = ''.join(chars)
            if printable:
                if not parts:
                    start = offset
                parts.append(s)
            elif parts:
                if offset - start >= 4:
                    yield start, offset - start, ''.join(parts)
                parts.clear()
            offset += len(s.encode('utf-8', 'surrogateescape'))
    if parts and offset - start >= 4:
        yield start, offset - start, ''.join(parts)

def emit(row):
    pos, size, text = row
    sys.stdout.buffer.write(('%d:%d\t%d\t%s\n' % (pos, size, size, text)).encode('utf-8'))

with open(path, encoding='utf-8', errors='surrogateescape', newline='') as f:
    before, after = deque(maxlen=context), 0
    if limit > 0:
        for row in strings(f):
            if limit and match(row[2]):
                for previous in before:
                    emit(previous)
                before.clear()
                emit(row)
                after = context
                limit -= 1
            elif after:
                emit(row)
                after -= 1
            else:
                before.append(row)
            if not limit and not after:
                break
AGY_BINARY_SEARCH
}
# od treats a leading zero as octal. Strip decimal padding without shell arithmetic.
agy_binary_number() {
  local n="$1"
  case "$n" in
    0[xX]*) n=\${n:2}; case "$n" in ''|*[!0123456789abcdefABCDEF]*) return 2;; esac; n=\${n#"\${n%%[!0]*}"}; n=\${n:-0};
      (( \${#n}<16 )) || { (( \${#n}==16 )) && [[ $n = [0-7]* ]]; } || return 2; printf '%d' "$((16#$n))";;
    ''|*[!0123456789]*) return 2;;
    *) n=\${n#"\${n%%[!0]*}"}; printf '%s' "\${n:-0}";;
  esac
}
agy_binary_read() {
  local start length
  case "$2" in *:*) ;; *) return 2;; esac
  start=$(agy_binary_number "\${2%%:*}") || return 2
  length=$(agy_binary_number "\${2#*:}") || return 2
  case "$length" in 0) return 0;; esac
  LC_ALL=C od -A x -v -t x1 -j "$start" -N "$length" < "$1"
}
`.trim().replaceAll('\\${', '${'),
}
