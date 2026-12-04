// Member addresses are literal archive names, never filesystem destinations.
export default {
  id: "archive",
  shell: String.raw`
agy_archive_detect() (
  local fmt tool
  shopt -s nocasematch
  case "$2" in directory|missing|unreadable) return 1;; esac
  case "$2:$3" in
    zip:*|jar:*|*:application/zip|*:application/java-archive) fmt=zip;;
    tar:*|*:application/x-tar) fmt=tar;;
    *) case "$1" in
      *.zip|*.jar) fmt=zip;; *.tar) fmt=tar;; *.tar.gz|*.tgz) fmt=tar.gz;; *) return 1;;
    esac;;
  esac
  case "$fmt:$1" in zip:*.jar) fmt=jar;; esac
  case "$fmt" in zip|jar) tool=unzip;; *) tool=tar;; esac
  printf '%s\tmember\t%s\n' "$fmt" "$tool"
)

# Both ZIP and JAR use PK signatures. Recheck here because read/outline get no hint.
agy_archive_is_zip() {
  local a b
  read -r a b < <(od -An -tu1 -N2 < "$1")
  [ "$a $b" = '80 75' ]
}

# Apple unzip can replace UTF-8 member bytes with '?'; prefer bsdtar there.
agy_archive_use_unzip() {
  agy_archive_is_zip "$1" && { [[ $OSTYPE != darwin* ]] || ! command -v tar >/dev/null 2>&1; }
}

# Check UTF-8 under a byte locale, including overlongs, surrogates and controls.
agy_archive_text_ok() {
  local LC_ALL=C
  printf '%s' "$1" | LC_ALL=C awk '
    BEGIN {c="[\200-\277]"; u="^([\t\r -~]|[\302-\337]" c "|\340[\240-\277]" c "|[\341-\354\356-\357]" c c "|\355[\200-\237]" c "|\360[\220-\277]" c c "|[\361-\363]" c c c "|\364[\200-\217]" c c ")*$"}
    $0 !~ u {exit 1}'
}

agy_archive_outline() (
  [ -z "\${2-}" ] || return 0
  local p=$1 kind name size
  case "$p" in /*) ;; *) p=./$p;; esac
  if [[ $OSTYPE == darwin* ]]; then export LC_ALL=en_US.UTF-8; else export LC_ALL=C.UTF-8; fi
  unset ZIPINFO ZIPINFOOPT TAR_OPTIONS
  set -o pipefail
  if agy_archive_use_unzip "$p"; then kind=zip; else kind=tar; fi
  { if [ "$kind" = zip ]; then unzip -Z -Ts "$p"; else tar --numeric-owner -tvf "$p"; fi; } |
    LC_ALL=C awk -v kind="$kind" '
      { if (kind=="zip" && $2 ~ /^[0-9]+\.[0-9]+$/ && $4 ~ /^[0-9]+$/ && $7 ~ /^[0-9]+\.[0-9]+$/) {s=$4; n=7}
        else if (kind=="tar" && $1 ~ /^[-d]/ && $2 ~ /^[0-9]+\/[0-9]+$/) {s=$3; n=5}
        else if (kind=="tar" && $1 ~ /^[-d]/ && $2 ~ /^[0-9]+$/ && $3 ~ /^[0-9]+$/) {s=$5; n=8}
        else next
        if (s !~ /^[0-9]+$/) next
        for(i=1;i<n;i++) sub(/^[^ ]+ +/, "")
        sub(/^[^ ]+ /, "")
        if ($0 !~ /[[:cntrl:]]/) print s "\t" $0
      }' | while IFS=$'\t' read -r size name; do
      # CLI listings escape controls ambiguously; extractors interpret glob characters.
      case "$name" in ''|-*|*'['*|*']'*|*'?'*|*'*'*|*'\'*|*'^'*|*[[:cntrl:]]*) continue;; esac
      agy_archive_text_ok "$name" || continue
      printf '%s\t%s\n' "$name" "$size"
    done
)

agy_archive_search() (
  set -o pipefail
  local pattern=$2
  [ "$4" != 1 ] || shopt -s nocasematch
  agy_archive_outline "$1" '' | (
    count=0
    while IFS=$'\t' read -r name size; do
      [ "$count" -lt "$6" ] || continue
      if [ "$3" = 1 ]; then [[ $name =~ $pattern ]] || continue
      else [[ $name == *"$pattern"* ]] || continue; fi
      printf '%s\t%s\t%s\n' "$name" "$size" "$name"
      count=$((count + 1))
    done
  )
)

agy_archive_read() (
  local p=$1 name=$2 size body LC_ALL=C
  case "$name" in ''|*/) return 1;; esac
  case "$p" in /*) ;; *) p=./$p;; esac
  set -o pipefail
  # Reject absent and duplicate names; do not let an address become a CLI pattern.
  size=$(agy_archive_outline "$p" '' | NAME="$name" awk -F '\t' '("/" $1)==("/" ENVIRON["NAME"]){n++;s=$2} END{if(n!=1)exit 1;print s}') || return 1
  unset UNZIP UNZIPOPT TAR_OPTIONS
  # A literal NUL makes read succeed: refuse the whole member before emitting bytes.
  # The success marker also preserves trailing newlines and catches extractor errors.
  if IFS= read -r -d '' body < <(
    if [[ $OSTYPE == darwin* ]]; then export LC_ALL=en_US.UTF-8; else export LC_ALL=C.UTF-8; fi
    if agy_archive_use_unzip "$p"; then unzip -p "$p" "$name" </dev/null; else tar -xOf "$p" -- "$name"; fi && printf '.'
  ); then return 1; fi
  [[ $body == *. ]] || return 1
  body=\${body%.}
  [ "\${#body}" = "$size" ] && agy_archive_text_ok "$body" || return 1
  printf '%s' "$body"
)
`.trim().replaceAll('\\${', '${'),
}
