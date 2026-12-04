export default String.raw`
agy_size() {
  local n="$1" suffix=B
  if [ "$n" -ge 1073741824 ]; then n=$(((n+536870912)/1073741824)); suffix=G
  elif [ "$n" -ge 1048576 ]; then n=$(((n+524288)/1048576)); suffix=M
  elif [ "$n" -ge 1024 ]; then n=$(((n+512)/1024)); suffix=K; fi
  pretty="$n$suffix"
}
agy_stat() { stat -c '%Y:%s' -- "$1" 2>/dev/null || stat -f '%m:%z' -- "$1" 2>/dev/null; }
agy_date() {
  local n="\${1%?}" unit="\${1: -1}" secs
  case "$unit" in d) secs=86400;; h) secs=3600;; w) secs=604800;; esac
  if [ -n "$secs" ]; then printf '%s\n' "$(( $(date +%s)-10#$n*secs ))"
  else date -d "$1" +%s 2>/dev/null || date -j -f '%Y-%m-%d %H:%M:%S' "$1 00:00:00" +%s 2>/dev/null; fi
}
agy_details() {
  local f="$1" epoch="$2" field value
  details=
  for field in $fields; do
    case "$field" in
      mode) value=\${stamp#*:*:}; value=\${value%%:*}
        [ -n "$stamp" ] || value=$(stat -c '%A' -- "$f" 2>/dev/null || stat -f '%Sp' -- "$f" 2>/dev/null);;
      owner) value=\${stamp#*:*:*:}; value=\${value%%:*}
        [ -n "$stamp" ] || value=$(stat -c '%U' -- "$f" 2>/dev/null || stat -f '%Su' -- "$f" 2>/dev/null);;
      mtime) if [ -n "$stamp" ] && [ "$epoch" != -1 ] && [ "$epoch" != -2 ]; then printf -v value '%(%Y-%m-%d %H:%M)T' "$epoch";
        else value=$(date -d "@$epoch" '+%Y-%m-%d %H:%M' 2>/dev/null || date -r "$epoch" '+%Y-%m-%d %H:%M' 2>/dev/null); fi;;
    esac
    details+=" $field=\${value:--}"
  done
}
agy_entry() {
  local f="$1" name="\${1##*/}" kind="$2" meta
  if [ -n "$glob" ] && ! [[ "$name" = $glob ]]; then return 1; fi
  if [ -n "$type" ] && [ "$kind" != "$type" ]; then return 1; fi
  if [ -n "$stamp" ]; then meta=\${stamp%:*:*}; else meta=$(agy_stat "$f") || return 1; fi
  epoch=\${meta%:*} size=\${meta#*:}
  [ -z "$newer" ] || [ "$epoch" -gt "$newer" ] || return 1
  [ -z "$older" ] || [ "$epoch" -lt "$older" ] || return 1
  [ "$size" -ge "$min" ] || return 1
  [ "$max" -lt 0 ] || [ "$size" -le "$max" ] || return 1
}
agy_scan() {
  local p="$1" level="$2" display="$3" indent="$4" f name item kind epoch size suffix count sub_b sub_f first start fits
  local pad pretty details stamp meta k=0 j
  local -a entries=("$p"/*)
  local -a stamps=()
  printf -v pad '%*s' "$indent" ''
  for f in "\${entries[@]}"; do
    if [[ $OSTYPE = msys* || $OSTYPE = cygwin* ]] && (( k % 256 == 0 )); then
      stamps=()
      while IFS= read -r -d '' j && IFS= read -r -d '' meta; do
        while ((\${#stamps[@]} < 256)) && [ "\${entries[k+\${#stamps[@]}]}" != "$j" ]; do stamps+=(''); done
        if ((\${#stamps[@]} < 256)); then stamps+=("$meta"); fi
      done < <(
        stat --printf='%n\0%Y:%s:%A:%U\0' -- "\${entries[@]:k:256}" 2>/dev/null
      )
    fi
    k=$((k+1))
    stamp=\${stamps[(k-1)%256]-}
    name=\${f##*/}
    if [ -d "$f" ]; then case "$name" in .git|node_modules|__pycache__|dist|.venv|.cache|.next|.pytest_cache) skipped=$((skipped+1)); continue;; esac; fi
    if [[ "$name" = *$'\n'* || "$name" = *$'\r'* ]]; then skipped=$((skipped+1)); continue; fi
    seen=$((seen+1)); if [ "$seen" -gt 12000 ]; then return; fi
    kind=l; suffix=; if [ ! -L "$f" ]; then
      if [ -d "$f" ]; then kind=d; suffix=/; elif [ -f "$f" ]; then kind=f; fi
    fi
    item="$display$name$suffix"
    start=\${#rows[@]}; first=$matched; sub_b=$matched_b; sub_f=$matched_f; fits=0
    if agy_entry "$f" "$kind"; then
      fits=1; matched=$((matched+1))
      if [ "$kind" = f ]; then matched_b=$((matched_b+size)); matched_f=$((matched_f+1)); fi
      pretty=; details=
      if [ "$kind" != d ]; then agy_size "$size"; pretty=" $pretty"; fi
      if [ -n "$fields" ]; then agy_details "$f" "$epoch"; fi
      rows[start]="$pad$name$suffix$pretty$details"
      names[start]="$item"
    else filtered=$((filtered+1)); fi
    if [ "$kind" = d ] && [ "$level" -gt 1 ]; then
      agy_scan "$f" "$((level-1))" "$item" "$((indent+2))"
      count=$((matched-first-fits))
      if [ "$count" -gt 40 ]; then
        while [ "\${#rows[@]}" -gt "$start" ]; do unset 'rows[\${#rows[@]}-1]' 'names[\${#names[@]}-1]'; done
        agy_size "$((matched_b-sub_b))"
        rows[start]="$pad$name/ ($((matched_f-sub_f)) files, $pretty)"
        names[start]="$item"; folded=$((folded+count))
      fi
    fi
  done
}
agy_list() {
  local root="$1" glob="$3" fields="$4" type="$5" newer= older= min="$8" max="$9"
  local skipped=0 seen=0 matched=0 matched_b=0 matched_f=0 filtered=0 folded=0 i epoch size old_glob stamp= pretty details=
  local -a rows=() names=()
  if [ -n "$6" ] && ! newer=$(agy_date "$6"); then agy_meta "error: invalid date $6"; return; fi
  if [ -n "$7" ] && ! older=$(agy_date "$7"); then agy_meta "error: invalid date $7"; return; fi
  if [ ! -d "$root" ]; then
    if [ -f "$root" ] && agy_entry "$root" f; then
      agy_size "$size"
      if [ -n "$fields" ]; then agy_details "$root" "$epoch"; fi
      agy_add 0 "[$qid] $root" "\${root##*/} $pretty$details"
    else agy_meta "not a matching file or directory: $root"; fi
    return
  fi
  old_glob=$(shopt -p nullglob dotglob || :); shopt -s nullglob dotglob
  agy_scan "\${root%/}" "$2" '' 0
  if [[ "$old_glob" = *'shopt -u nullglob'* ]]; then shopt -u nullglob; fi
  if [[ "$old_glob" = *'shopt -u dotglob'* ]]; then shopt -u dotglob; fi
  for ((i=0;i<\${#rows[@]};i++)); do agy_add 0 "[$qid] \${names[i]}" "\${rows[i]}"; done
  agy_meta "已跳过 $skipped 个"
  if [ -n "$glob$type$newer$older" ] || [ "$min" -ge 0 ] || [ "$max" -ge 0 ] || [ "$folded" -gt 0 ]; then
    agy_meta "过滤后 $matched 项，已省略 $((filtered+folded)) 项（过滤 $filtered，折叠 $folded）"
  fi
  if [ "$seen" -gt 12000 ]; then agy_meta '已到扫描上限，计数为已扫描部分；请按子目录缩小。'; fi
}
`.trim().replaceAll('\\${', '${')
