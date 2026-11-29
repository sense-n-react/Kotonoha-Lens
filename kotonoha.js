/*
 * (setq js-indent-level 2)
 */

var start_t    = new Date().getTime();
var log_indent = 0;

function log( msg ) {
  if ( msg == '' ) {
    start_t = new Date().getTime();
  }
  else {
    if ( msg[0] == '<' )  log_indent -= 2;
    let diff  = new Date().getTime() - start_t;
    let space = "                 ".slice( 0, log_indent );
    console.log( "%s: %s%s", ("  " + diff).slice(-3), space, msg );
    if ( msg[0] == '>' )  log_indent += 2;
  }
}

// カタカナ -> ひらがな
function kataToHira( str ) {
  return  str.replace(/[\u30A1-\u30FA]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

// ひらがな -> カタカナ
function hiraToKata(str) {
  return str.replace(/[\u3041-\u3096]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) + 0x60)
  );
}

// 重複除去した上で並べ替えた Array を返す
function uniqSorted( a ) { return Array.from( new Set( a ) ).sort();  }

// innerHTML に生の単語を差し込む前にエスケープする
function escapeHTML( str ) {
  return str.replace( /[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]) );
}

// 連想配列をソートして Array を返す
function dic_sort( dic ) {
  log( "> dic_sort()" );

  let keys = Object.keys( dic );
  log( "size = " + keys.length );

  let array = keys.map( k => ({ key: k, value: dic[k] }) );
  array.sort( (a, b) => b.value - a.value );  // reverse

  log( "<" );
  return array;
}

function update_doc( id, html ) {
  log( "> update_doc " + id  );
  document.getElementById( id ).innerHTML = html;
  log( "<" )
}

// 重い処理の途中で、一定時間ごとに event loop へ制御を戻す（入力やスクロールを止めない）
var last_yield_t = 0;
async function yieldIfNeeded() {
  if ( performance.now() - last_yield_t < YIELD_INTERVAL_MS )  return;
  await new Promise( resolve => setTimeout( resolve, 0 ) );
  last_yield_t = performance.now();
}

//
// 定数
//
const YIELD_INTERVAL_MS    = 10;  // この時間(ms)を超えて処理を続けたら event loop へ制御を戻す
const GREP_CHECK_STEP      = 256; // grep() が何単語ごとに yield / 中断チェックをするか
const LAZY_INITIAL_LINES   = 100; // 候補表示で最初に描画する行数
const LAZY_APPEND_LINES    = 100; // スクロールの終端に近づいたときに追加する行数
const LAZY_SCROLL_MARGIN   = 200; // 終端まで残りこの px 未満になったら追加する
const HIST_CHARS_COLUMNS   = 6;   // 文字ヒストグラムの1行あたりの表示数
const REFINE_WORDS_COLUMNS = 3;   // 絞り込み候補の1行あたりの表示数
const INPUTS_STORAGE_KEY   = 'kotonoha_lens_inputs'; // 入力欄の内容を保存する localStorage のキー

const cur_chars = {
  hit_1  : "", hit_2  : "", hit_3  : "", hit_4  : "",  hit_5  : "",
  blow_1 : "", blow_2 : "", blow_3 : "", blow_4 : "",  blow_5 : "",
  none : "dummy"  // 初期状態で「入力変化」ありにするため
};

//全 ひらがな
const  KANA_LIST =
      `あいうえお  かきくけこ
       さしすせそ  たちつてと
       なにぬねの  はひふへほ
       まみむめも  やゆよ
       らりるれろ  わ      を
       がぎぐげご  ざじずぜぞ
       だぢづでど  ばびぶべぼ
       ぱぴぷぺぽ  ぁぃぅぇぉ
       っゃゅょ    んー`.replace( /\s+/g, '' ).split('');

const NON_KANA_REGE = new RegExp( "[^" +
                                  KANA_LIST.join('') +
                                  hiraToKata( KANA_LIST.join('') ) +
                                  "]" );
// 単語辞書
const dict = {
  words:       [], // 単語（表記そのまま）
  hira:        [], // 単語をひらがな化したもの
  chars:       [], // 単語に含まれる文字（重複除去 + ソート済み）
  html:        [], // 単語を HTML エスケープしたもの（表示用に起動時に 1 回だけ作る）
  first:       [], // 同じ表記の単語が前にも出てきていなければ true（絞り込み候補で 1 回だけ数える）
};

var in_analyze     = false;
var input_pending  = false; // in_analyze 中に入力の変化があったかどうか

function start() {
  log( '' )
  log( "> start");
  //
  // kotonoha.txt を内容から dict.words[] を作る
  //
  const seen = new Set();
  const push = (wd) => {
    let hira = kataToHira( wd );
    dict.words.push( wd );
    dict.html.push( escapeHTML( wd ) );
    dict.first.push( !seen.has( wd ) );
    seen.add( wd );
    dict.hira.push( hira );
    let ua = uniqSorted( hira.split( '' ) );   // ['た','ま','て','ば','こ']
    dict.chars.push( ua );                     // ['たまてばこ']
  };

  let lead = '';
  db_text.split( /\n/).forEach( line => {
    // 空白 , / で分割
    let words = line.split( /[,、\/／　 ]+/ ).filter( (s) => s != '' );

    if ( words.length == 1 && words[0].length == 5 ) { // 5文字
      // かわりもの
      push( words[0] );
    }
    else if ( words.length > 0 ) {
      //かん　きゃく　きゅう　きょう
      //　　　ぎょう
      if ( line.search( /^[　 ]/ ) == -1 ) { // 行頭が空白ではない
        lead = words.shift();
      }
      words.forEach( wd => {
        push( lead + wd );
      });
    }
  });

  Object.keys(cur_chars).forEach( id => {
    let btn = document.getElementById( id )
    btn.addEventListener( "input", check_input );
  });

  setupLazyScroll( 'candidate_words' );
  setupLazyScroll( 'refine_words' );

  loadInputs();

  log( "< start");
  check_input();
};

//
// 入力欄の内容の永続化（ページの再読み込みでクリアされないように）
//
function saveInputs() {
  let data = {};
  Object.keys(cur_chars).forEach( id => {
    data[id] = document.getElementById( id ).value;
  });
  try {
    localStorage.setItem( INPUTS_STORAGE_KEY, JSON.stringify( data ) );
  } catch (e) {
    console.log( "saveInputs() failed: " + e );
  }
}

function loadInputs() {
  let raw = null;
  try {
    raw = localStorage.getItem( INPUTS_STORAGE_KEY );
  } catch (e) {
    console.log( "loadInputs() failed: " + e );
  }
  if ( !raw ) return;

  try {
    let data = JSON.parse( raw );
    Object.keys(cur_chars).forEach( id => {
      if ( typeof data[id] == 'string' ) {
        document.getElementById( id ).value = data[id];
      }
    });
  } catch (e) {
    console.log( "loadInputs() failed to parse: " + e );
  }
}

function OnClearClick() {
  log( "click() OnClearClick" );
  Object.keys(cur_chars).forEach( id => {
    document.getElementById( id ).value = '';
  });
  check_input();
};

function check_input() {
  saveInputs();

  if ( in_analyze ) {
    // analyze() が終わったタイミングで自分自身が再度呼ばれるようにする
    input_pending = true;
    log( "check_input() delayed: in_analyze" );
    return;
  }

  log( '' );
  log( "> check_input()" );

  // input欄の内容を読み込んで analyze() を呼ぶ
  let changed = false;
  Object.keys(cur_chars).forEach( id => {
    let str = document.getElementById( id ).value;
    if ( str != cur_chars[ id ] && str.search( NON_KANA_REGE ) == -1 )  {
      // かな以外の文字が含まれている場合は analyze() を呼ばない
      changed = true;
      cur_chars[ id ] = kataToHira( str );
    }
  });
  if ( changed )  analyze();

  log( "< check_input()" );
}

//
//
// 直近の検索結果に関する状態
let searchState = {
  candidateChars: {},   // 現在の候補単語に含まれる文字とその出現回数
  mustRE:         null, // 「当たり」「おしい」文字にマッチする正規表現
  mustKanaDic:    {},   // 「当たり」「おしい」文字の有無を引けるハッシュ
};

//
// 長い一覧は先頭の LAZY_INITIAL_LINES 行だけを描画し、
// 残りはスクロールが終端に近づいたときに追加する（全件を DOM に入れると重いため）
// 表示内容は全件描画した場合と同じ。format() は行の配列を html にする関数。
//
const lazyLists = {};  // id => { lines, format, shown }

function appendLazy( id, count ) {
  let st = lazyLists[ id ];
  if ( !st || st.shown >= st.lines.length )  return;
  let end = Math.min( st.lines.length, st.shown + count );
  document.getElementById( id ).insertAdjacentHTML( 'beforeend',
    st.format( st.lines.slice( st.shown, end ) ) + "<br>" );
  st.shown = end;
}

function renderLazy( id, lines, format ) {
  lazyLists[ id ] = { lines: lines, format: format, shown: 0 };
  update_doc( id, '' );
  appendLazy( id, LAZY_INITIAL_LINES );
}

function setupLazyScroll( id ) {
  let box = document.getElementById( id ).closest( '.box' );
  box.addEventListener( "scroll", () => {
    while ( box.scrollHeight - box.scrollTop - box.clientHeight < LAZY_SCROLL_MARGIN &&
            lazyLists[ id ] && lazyLists[ id ].shown < lazyLists[ id ].lines.length ) {
      appendLazy( id, LAZY_APPEND_LINES );
    }
  });
}

async function grep( pattern, blow_chars, ng_chars ) {
  log( "> grep( "+ pattern + ")" );

  let candidate_words = [];
  searchState.candidateChars = {};

  let match_re = new RegExp( kataToHira( pattern ) )
  let ng_re    = new RegExp( "[" + kataToHira( ng_chars ) + "]" );

  let blow_a   = blow_chars.split('')
  let lines    = [];

  for ( let i = 0; i < dict.words.length; ++i ) {
    // 8000回ループの間、時々 event loopに制御を渡し、
    // 入力が変わっていたら（結果が使われないので）中断する
    if ( i % GREP_CHECK_STEP == 0 ) {
      await yieldIfNeeded();
      if ( input_pending )  return false;
    }

    let wd = dict.hira[i];

    if (
      // おしい文字全てが含まれている
      ( blow_a.length == 0 || blow_a.every( (c) => wd.indexOf(c) >= 0 ) ) &&
        // どの NG 文字にも一致しない
      ( ng_chars.length == 0 || wd.search( ng_re ) == -1 ) &&
        // 検索パターンに一致
      match_re.test( wd ) ) {

      // 候補単語に追加
      candidate_words.push( dict.words[i] );
      // 文字の使用頻度
      dict.chars[i].forEach( c => {
        searchState.candidateChars[c] = ( searchState.candidateChars[c] || 0 ) + 1;
      });
      // ５単語 単位で改行
      if ( ( candidate_words.length - 1 ) % 5 == 0 ) {      // 行頭
        lines.push( escapeHTML( dict.words[i] ) );
      }
      else {
        lines[ lines.length - 1 ] += "　" + escapeHTML( dict.words[i] );  // 空白に続けて追加
      }
    }
  }

  let html = [
    ( blow_chars.length > 0 )? ( "「" + blow_chars + "」を含み、<br>" ) : '',
    ( ng_chars.length > 0   )? ( "「" + ng_chars + "」を含まず、<br>" ) : '',
    "'",
    pattern.replace(/\./g,'・').replace( /\[(.)\]/g, "$1" ),
    "' に一致する候補：",
    candidate_words.length + "件<br>"
  ].join('');

  update_doc( 'grep_condition',  html );

  // 候補単語に色を付ける（スクロールで追加される分も、この時点の mustRE を使う）
  const mustRE = searchState.mustRE;
  renderLazy( 'candidate_words', lines,
    chunk => chunk.join( "<br>" ).replace( mustRE, '<span class="B">$&</span>' )
  );

  log( "< grep()" );
  return true;
}

//
// 候補単語の含まれる文字のヒストグラム
//
async function show_used_chars() {
  log( "> show_used_chars()" );

  //  searchState.candidateChars : { k1:v1, k2:v2, ,,, ]    c と その出現回数
  //  dic_sort : [{km:vm}, {kn:vn} ....]     <= {k:v} の配列にして v でsort
  //
  let chars = dic_sort( searchState.candidateChars );
  let text = ""
  for ( let i = 0; i < chars.length; i += HIST_CHARS_COLUMNS ) {
    text += chars.slice( i, i + HIST_CHARS_COLUMNS ).
      map( (h) => ( '    ' + h.value ).slice( -4 ) + ':' + h.key ).
      join( '　' ).
      replace( searchState.mustRE, '<span class="B">$&</span>' ) + "<br>";
  }

  // must_chars を赤で表示
  update_doc( 'hist_chars',
              text
            );

  log( "< show_used_chars()" );
  // 検索結果をさらに絞り込むために効果的な単語をリストする
}


//
// 絞り込みのための候補単語の表示
//
async function refine() {
  log( "> refine()" );

  log( "> score" );
  // dict.words[] の単語に rate で重みを付ける
  // （同じ表記の単語は最初の 1 つだけ。重みゼロは対象外）
  const n  = dict.words.length;
  const cc = searchState.candidateChars;
  const mk = searchState.mustKanaDic;
  let score = new Int32Array( n );
  let max   = 0;
  for ( let i = 0; i < n; i++ ) {
    if ( !dict.first[i] )  continue;
    let s  = 0;
    const cs = dict.chars[i];
    for ( let j = 0; j < cs.length; j++ ) {
      const c = cs[j];
      if ( mk[ c ] == 0 )  s += cc[c] || 0;   // 必ず含まれる文字ではないものだけ数える
    }
    score[i] = s;
    if ( s > max )  max = s;
  }
  // => { けものみち:9, わさびもち:10, ちょっけつ: 8,,, }

  // 重みの大きい順に並べる（同じ重みなら辞書の順）: 計数ソート
  let start_of = new Int32Array( max + 2 );
  for ( let i = 0; i < n; i++ )  if ( score[i] > 0 )  start_of[ max - score[i] + 1 ]++;
  for ( let k = 1; k < start_of.length; k++ )  start_of[k] += start_of[k - 1];
  const total  = start_of[ start_of.length - 1 ];
  let   sorted = new Int32Array( total );   // 重みの大きい順の dict の添字
  for ( let i = 0; i < n; i++ )  if ( score[i] > 0 )  sorted[ start_of[ max - score[i] ]++ ] = i;
  log( "<" );

  // 行単位でスライス
  let lines = [];
  log( "> make lines" );
  let line = '';
  for ( let k = 0; k < total; k++ ) {
    const i = sorted[k];
    const e = ( '    ' + score[i] ).slice( -5 ) + ':' + dict.html[i];
    line = ( k % REFINE_WORDS_COLUMNS == 0 )? e : line + '　' + e;
    if ( k % REFINE_WORDS_COLUMNS == REFINE_WORDS_COLUMNS - 1 || k == total - 1 )  lines.push( line );
  }
  log( "<" );
  // => " 10:わさびもち　9:おともだち　9: けものみち"
  //    "  8:ちょっけつ
  //

  // 検索結果の中の candidate_words に含まれない文字をorange表示
  // するための RegExp => rege2
  // 候補単語の文字を削除
  let unused_chars = KANA_LIST.join('').replace(
    new RegExp( '[' + Object.keys( searchState.candidateChars ).join('') + ']', 'g' ),
    '' );
  let unused_re = new RegExp( '[' + unused_chars + hiraToKata(unused_chars) + ']+', 'g' );

  // 候補単語に色を付ける（スクロールで追加される分も、この時点の mustRE を使う）
  const mustRE = searchState.mustRE;
  renderLazy( 'refine_words', lines,
    chunk => chunk.join( "<br>" ).
      replace( mustRE,   '<span class="R">$&</span>' ).
      replace( unused_re, '<span class="O">$&</span>' )
  );
  update_doc( 'refine_num', '' + total );
  log( "< refine()" );
}

//
// キー入力で呼ばれる
// <input>の内容を取り出して grep(), show_used_chars(), refine() を呼ぶ
//
async function analyze() {
  in_analyze    = true;
  last_yield_t  = performance.now();
  let aborted   = false;  // 入力が変わったので途中で打ち切ったか
  try {
    log( "> analyze()" );
    const h = (i) => cur_chars[ "hit_"  + i ];  // 当たりの文字
    const b = (i) => cur_chars[ "blow_" + i ];  // おしい文字

    let hit_c  =  [1,2,3,4,5].map( i => h(i) ).join('');
    let blow_c =  [1,2,3,4,5].map( i => b(i) ).join('');
    let pattern = [1,2,3,4,5].map( i =>
      ( h(i).length > 0 )? ( '['  + h(i) + ']' ) : //そこに含まれる
      ( b(i).length > 0 )? ( '[^' + b(i) + ']' ) : // そこには含まれない
      '.'                                          // なんでもOK
    ).join('');
    let ng_chars = cur_chars[ "none" ];

    // 必ず含まれる文字の RegEx
    let must_chars = uniqSorted( ( hit_c + blow_c ).split('') ).join('');
    KANA_LIST.forEach( c => {
      searchState.mustKanaDic[ c ]  = must_chars.indexOf( c ) >= 0 ? 1: 0;
    });
    searchState.mustRE = new RegExp( '[' + must_chars + hiraToKata(must_chars) + ']', 'g' );

    // blow_chars を含み、cur_chars[ "none" ]を含まず
    // pattern にマッチする 単語 を調べる
    // その単語に含まれる文字 => searchState.candidateChars
    if ( !await grep( pattern, blow_c, ng_chars ) ) {
      aborted = true;
      return;
    }

    // 検索結果の単語に含まれる文字(searchState.candidateChars)を頻度順に表示
    await show_used_chars();

    // 絞り込みのための候補単語を表示
    // （grep() の最後の yield の後は処理が途切れないので、ここで入力が変わることはない）
    await refine();

    log( "< analyze()" );
  }
  catch ( e ) {
    console.error( "analyze() failed: ", e );
  }
  finally {
    // 例外が起きても in_analyze を戻す（戻さないと以後の入力が全て無視される）
    in_analyze = false;

    // analyze() 実行中に入力が変化していたら、続けてチェックする
    if ( input_pending ) {
      input_pending = false;
      check_input();
      // 入力が実質変わっていなくても、中断した分の表示は更新しておく
      if ( aborted && !in_analyze )  analyze();
    }
  }
}

start();
