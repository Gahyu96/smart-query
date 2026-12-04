export default String.raw`
agy_candidate() {
  local id="$1" p="$2" addr="$3" out
  if [ "$id" = text ] && [[ "$addr" =~ ^[0-9]+(:[0-9]+)?$ ]]; then
    agy_text_v2_read "$p" "\${addr%:*}" "\${addr##*:}"
  else
    "agy_\${id}_read" "$p" "$addr"
  fi
}
agy_block_read() {
  local p="$1" addr="$2" expect="$3" legacy="$4" id=text stamp out loc rc
  local selected= location= kind= loc_legacy="$legacy"
  if [ "$loc_legacy" = 0 ] && [[ "$addr" =~ ^[1-9][0-9]*(:[1-9][0-9]*)?$ ]]; then loc_legacy=1; fi
  agy_loc "$p" 1 "$loc_legacy"
  rc=$?
  case "$rc" in
    3|4) agy_meta "not a regular file: $p"; return;;
    2) return;;
    1) if [ "$legacy" = 1 ] || [ -z "$selected" ] || [ "$selected" = binary ]; then return; fi;;
  esac
  stamp=$(agy_stat "$p") || stamp=-
  if [ -n "$expect" ] && [ "$expect" != "$stamp" ]; then
    agy_meta "文件已变更：期望 $expect，实际 $stamp；请重新定位。"; return
  fi
  if [ "$legacy" = 0 ]; then
    id="$selected"
    if [[ "$addr" =~ ^L[1-9][0-9]*:C[1-9][0-9]*-C[1-9][0-9]*$ ]]; then
      case "$kind" in text|markdown|source|xml|html|log|csv|tsv) id=text;; esac
    elif [[ "$addr" =~ ^[1-9][0-9]*(:[1-9][0-9]*)?$ ]]; then
      case "$selected" in json) id=text;; esac
    fi
    if [ -z "$id" ]; then agy_meta '该格式尚无结构化读取适配器。'; return; fi
  fi
  agy_read_piece "$id" "$p" "$addr" "$stamp" 1 0 ''
}
agy_read_piece() {
  local id="$1" p="$2" addr="$3" stamp="$4" level="$5" bytes="$6" title="$7" out label a b n=0 total=0 chunk chunk_title first last middle threshold
  threshold=$((BYTE_LIMIT-BYTE_LIMIT/20)); if [ "$level" = 1 ] && [ "$batch_n" -gt 1 ] && { [ "$id" != text ] || [[ "$addr" = *:* && "\${addr%:*}" != "\${addr##*:}" ]]; }; then ((threshold<=3000)) || threshold=3000; fi
  if [ "$level" -eq 1 ]; then
    if [ "$id" = text ] && [[ "$addr" =~ ^[0-9]+(:[0-9]+)?$ ]]; then
      bytes=$(awk -v a="\${addr%:*}" -v b="\${addr##*:}" 'NR>b{exit} NR>=a{s+=length($0)+1} END{print s+0}' < "$p")
    fi
  fi
  local -a addresses sizes titles
  out=$(agy_candidate "$id" "$p" "$addr" 2>&1 | head -c $((BYTE_LIMIT+1)))
  [ "$bytes" -gt 0 ] || bytes=\${#out}
  label="[$qid] $p @ $addr | $bytes B | fp=$stamp | \${title:-范围 $addr} | hits=0"
  agy_units "$out"
  if [ "\${#out}" -le "$threshold" ] && [ "$units" -le "$((CHAR_LIMIT-CHAR_LIMIT/16))" ]; then
    [ -n "$out" ] || out='(no output)'
    agy_add 0 "$label" "$out"; return
  fi
  if [ "$level" -ge 3 ]; then
    agy_add 0 "$label；第 3 层仍放不下，建议先 search 缩小或按标题挑选。" ''; return
  fi
  if [ "$id" = text ] && [[ "$addr" =~ ^[0-9]+:[0-9]+$ ]]; then
    first=\${addr%:*}; last=\${addr##*:}
    while IFS=$'\t' read -r a b chunk_title; do
      if [ "$n" -lt 13 ]; then addresses[n]=$a sizes[n]=$b titles[n]=$chunk_title; fi
      total=$((total+b)); n=$((n+1))
    done < <(agy_text_outline "$p" "$first" "$last" "$((batch_n>1 ? 750 : 2000))")
  elif [ "$id" != text ]; then
    while IFS=$'\t' read -r a b chunk_title; do
      [[ "$b" =~ ^[0-9]+$ ]] || continue
      if [ "$n" -lt 13 ]; then addresses[n]=$a sizes[n]=$b titles[n]=$chunk_title; fi
      total=$((total+b)); n=$((n+1))
    done < <("agy_\${id}_outline" "$p" "$addr")
  fi
  if [ "$n" -gt 12 ]; then
    agy_add 0 "$label；该范围拆出 $n 块共 $(((total+1023)/1024)) KB，通常无需全读，建议先 search 缩小或按标题挑选。" ''
    # The directory keeps only the parent. Give the query an intact first
    # child as its reservation, without enumerating all the other children.
    agy_read_piece "$id" "$p" "\${addresses[0]}" "$stamp" "$((level+1))" "\${sizes[0]}" "\${titles[0]}"
  elif [ "$n" -le 1 ]; then
    if [ "$id" = text ] && [[ "$addr" =~ ^[0-9]+(:[0-9]+)?$ ]] && [ "\${addr%:*}" != "\${addr##*:}" ]; then
      first=\${addr%:*}; last=\${addr##*:}; middle=$(((first+last)/2))
      agy_read_piece "$id" "$p" "$first:$middle" "$stamp" "$((level+1))" 0 "$title"
      agy_read_piece "$id" "$p" "$((middle+1)):$last" "$stamp" "$((level+1))" 0 "$title"
    else agy_add 0 "$label；该范围无法再拆小且没有命中地址，建议先 search 缩小或按标题挑选。" ''; fi
  else
    for ((chunk=0;chunk<n;chunk++)); do
      agy_read_piece "$id" "$p" "\${addresses[chunk]}" "$stamp" "$((level+1))" "\${sizes[chunk]}" "\${titles[chunk]}"
    done
  fi
}
`.trim().replaceAll('\\${', '${')
