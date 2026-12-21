/*
 * 퍼드(FERD) 질의회신 해설 페이지 자동 생성기
 *
 *  - 저장소 최상위의 qa-data*.js 파일을 모두 읽어서
 *    expert(전문가 의견)가 있는 질의회신만 상세 페이지로 만듭니다.
 *  - 생성물: qa/*.html, qa/qa.css, qa/search-index.json, qa-board.html, sitemap-qa.xml
 *  - 실행: node tools/build-qa.js   (GitHub Actions가 자동 실행)
 *
 *  js 파일에 넣을 수 있는 항목
 *    expert   : 전문가 의견 (필수, 이게 있어야 페이지가 생성됨)
 *    seoTitle : 페이지 제목 (선택, 없으면 title 사용)
 *    lawRef   : 근거 법령 표시 (선택)
 *    pub      : 공개일 "2027-01-05" (선택, 이 날짜가 되면 자동 공개 / 없으면 바로 공개)
 *
 *  매일 00시 무렵 GitHub Actions가 자동 실행되어, 공개일이 된 해설을 페이지로 만듭니다.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ===== 설정 ===== */
const SITE = 'https://ferd.co.kr';
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'qa');
const TPL_DIR = path.join(__dirname, 'templates');
/* 오늘 날짜 (한국 시간) */
const TODAY = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
/* 미리보기용: node tools/build-qa.js --all 로 실행하면 공개일과 무관하게 전부 생성 */
const SHOW_ALL = process.argv.indexOf('--all') > -1;

/* 예전에 손으로 만든 해설 페이지 (목록에 계속 표시) */
/* 예: { url: 'qa-1.html', title: '제목', category: '분야' } */
const EXTRA_PAGES = [];

/* ===== 유틸 ===== */
function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function plain(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
}
function paragraphs(text) {
    return String(text || '').split(/\r?\n/)
        .map(function (l) { return l.trim(); })
        .filter(Boolean)
        .map(function (l) { return '<p>' + esc(l) + '</p>'; })
        .join('\n                ');
}
/* "법적 근거: ..." 처럼 시작하는 문단은 소제목이 있는 카드로 분리 */
function expertHtml(text) {
    const blocks = [];
    String(text || '').split(/\r?\n/)
        .map(function (l) { return l.trim(); })
        .filter(Boolean)
        .forEach(function (l) {
            const m = l.match(/^([^:：]{2,20})[:：]\s*(.+)$/);
            if (m && !/[.。]/.test(m[1])) {
                blocks.push({ head: m[1].trim(), body: [m[2]] });
            } else if (blocks.length) {
                blocks[blocks.length - 1].body.push(l);
            } else {
                blocks.push({ head: '', body: [l] });
            }
        });
    return blocks.map(function (b) {
        return '<div class="expert-item">' + (b.head ? '<h3>' + esc(b.head) + '</h3>' : '') +
            b.body.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>';
    }).join('\n                ');
}
function fill(tpl, map) {
    return tpl.replace(/\{\{(\w+)\}\}/g, function (all, key) {
        return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : all;
    });
}
function fail(msg) {
    console.error('\n❌ 페이지 생성 중단: ' + msg + '\n   (기존 홈페이지는 그대로 유지됩니다)\n');
    process.exit(1);
}

/* ===== 1. qa-data*.js 읽기 ===== */
const files = fs.readdirSync(ROOT)
    .filter(function (f) { return /^qa-data\d*\.js$/.test(f); })
    .sort(function (a, b) {
        var na = parseInt((a.match(/\d+/) || ['0'])[0], 10);
        var nb = parseInt((b.match(/\d+/) || ['0'])[0], 10);
        return na - nb;
    });

if (!files.length) fail('qa-data*.js 파일을 찾지 못했습니다.');

const items = [];
let waiting = 0;
let order = 0;

files.forEach(function (file) {
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const varMatch = code.match(/(?:const|let|var)\s+(\w+)\s*=\s*\[/);
    if (!varMatch) {
        if (code.indexOf('expert:') < 0) { console.log('  ⚠ ' + file + ' : 형식이 달라 건너뜀 (해설 없음)'); return; }
        fail(file + ' 에서 "const 이름 = [" 형식을 찾지 못했습니다.');
    }

    let list;
    try {
        list = vm.runInNewContext(code + '\n;' + varMatch[1], {}, { filename: file });
    } catch (e) {
        /* 해설이 없는 파일은 오류가 있어도 건너뜀 (홈페이지 배포는 계속) */
        if (code.indexOf('expert:') < 0) { console.log('  ⚠ ' + file + ' : 읽기 오류로 건너뜀 (해설 없음)'); return; }
        const where = (String(e.stack).match(new RegExp(file.replace('.', '\\.') + ':(\\d+)')) || [])[1];
        fail(file + (where ? ' ' + where + '번째 줄 근처' : '') + ' 문법 오류 → ' + e.message +
            '\n   (쉼표, 따옴표, 백틱(`) 짝이 맞는지 확인하세요)');
    }

    const header = (code.match(/\/\*([\s\S]*?)\*\//) || ['', ''])[1];
    const headerLines = header.split('\n').map(function (l) { return l.trim(); })
        .filter(function (l) { return l && !/^=+$/.test(l); });
    const srcMatch = header.match(/출처\s*[:：]\s*(.+)/);
    const source = srcMatch ? srcMatch[1].trim() : (headerLines[0] || '정부 질의회신');
    /* 페이지 주소 구분: qa-data.js → q0, qa-data3.js → q3 */
    const prefix = 'q' + ((file.match(/\d+/) || ['0'])[0]);

    const seen = {};
    list.forEach(function (row) {
        if (!row || !row.expert || !String(row.expert).trim()) return;
        const pub = row.pub ? String(row.pub).trim() : '';
        if (pub && !/^\d{4}-\d{2}-\d{2}$/.test(pub)) fail(file + ' id ' + row.id + ' 의 pub 날짜 형식이 잘못되었습니다. (예: "2027-01-05")');
        if (!SHOW_ALL && pub && pub > TODAY) { waiting++; return; }
        if (row.id == null) fail(file + ' 에 id가 없는 해설 항목이 있습니다. (제목: ' + row.title + ')');
        if (seen[row.id]) fail(file + ' 에서 id ' + row.id + ' 이(가) 중복됩니다.');
        seen[row.id] = true;
        items.push({
            file: file,
            slug: prefix + '-' + String(row.id).padStart(4, '0'),
            id: row.id,
            category: plain(row.category) || '기타',
            title: plain(row.seoTitle || row.title),
            question: row.question,
            answer: row.answer,
            expert: row.expert,
            lawRef: plain(row.lawRef),
            source: source,
            varName: varMatch[1],
            pub: pub || TODAY,
            order: order++
        });
    });
    console.log('  ' + file + ' : 공개 ' + Object.keys(seen).length + '건');
});

/* 공개일 순서로 정렬 (같은 날은 파일·번호 순) */
items.sort(function (a, b) { return a.pub < b.pub ? -1 : a.pub > b.pub ? 1 : a.order - b.order; });
console.log('  오늘(' + TODAY + ') 기준 공개 ' + items.length + '건, 공개 대기 ' + waiting + '건');

/* ===== 2. 상세 페이지 생성 ===== */
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.copyFileSync(path.join(TPL_DIR, 'qa.css'), path.join(OUT_DIR, 'qa.css'));

/* 지난 빌드에서 만든 페이지 중 해설이 삭제된 것은 정리 */
fs.readdirSync(OUT_DIR).forEach(function (f) {
    if (/^q\d+-\d{4}\.html$/.test(f) && !items.some(function (it) { return it.slug + '.html' === f; })) {
        fs.unlinkSync(path.join(OUT_DIR, f));
    }
});

const detailTpl = fs.readFileSync(path.join(TPL_DIR, 'detail.html'), 'utf8');

items.forEach(function (it, i) {
    const url = SITE + '/qa/' + it.slug + '.html';
    const q = plain(it.question).replace(/^[●•☑ㆍ·\-\s]+/, '');
    const desc = (q.length > 110 ? q.slice(0, 110) + '…' : q) + ' – 소방 전문가 실무 해설';

    const related = items.filter(function (o) { return o !== it && o.category === it.category; })
        .sort(function (a, b) {
            const da = (a.file === it.file ? 0 : 100000) + Math.abs(a.id - it.id);
            const db = (b.file === it.file ? 0 : 100000) + Math.abs(b.id - it.id);
            return da - db;
        }).slice(0, 5);
    const relatedHtml = related.length
        ? '<section class="related">\n            <h2>같은 분야 질의회신 해설</h2>\n            <ul>\n' +
          related.map(function (r) { return '                <li><a href="' + r.slug + '.html">' + esc(r.title) + '</a></li>'; }).join('\n') +
          '\n            </ul>\n        </section>'
        : '';

    const prev = items[i - 1];
    const next = items[i + 1];

    const jsonld = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: it.title,
        description: desc,
        inLanguage: 'ko-KR',
        mainEntityOfPage: url,
        datePublished: it.pub,
        author: { '@type': 'Organization', name: '퍼드(FERD)', url: SITE },
        publisher: { '@type': 'Organization', name: '퍼드(FERD)', url: SITE }
    }).replace(/</g, '\\u003c');

    const html = fill(detailTpl, {
        PAGE_TITLE: esc(it.title + ' | 질의회신 전문가 해설 | 퍼드(FERD)'),
        TITLE: esc(it.title),
        DESCRIPTION: esc(desc),
        KEYWORDS: esc([it.category, '질의회신', '질의회신 해설', it.source + ' 질의회신', '소방법', '퍼드'].join(', ')),
        URL: url,
        JSONLD: jsonld,
        CATEGORY: esc(it.category),
        SOURCE: esc(it.source),
        LAW_CHIP: it.lawRef ? '<span class="result-law">' + esc(it.lawRef) + '</span>' : '',
        QUESTION: esc(String(it.question || '').trim()),
        ANSWER: esc(String(it.answer || '').trim()),
        EXPERT: expertHtml(it.expert),
        RELATED: relatedHtml,
        PREV: prev ? '<a class="prev" href="' + prev.slug + '.html"><small>‹ 이전 해설</small>' + esc(prev.title) + '</a>' : '<span></span>',
        NEXT: next ? '<a class="next" href="' + next.slug + '.html"><small>다음 해설 ›</small>' + esc(next.title) + '</a>' : '<span></span>'
    });
    fs.writeFileSync(path.join(OUT_DIR, it.slug + '.html'), html);
});

/* ===== 3. 목록 페이지(qa-board.html) ===== */
const boardList = items.slice().reverse().map(function (it) {
    return { url: 'qa/' + it.slug + '.html', title: it.title, category: it.category, law: it.lawRef };
}).concat(EXTRA_PAGES);

const rowsHtml = boardList.map(function (r) {
    return '            <a class="qa-item" href="' + esc(r.url) + '" data-c="' + esc(r.category) + '">' +
        '<div class="qa-item-body"><span class="qa-item-cat">' + esc(r.category) + '</span>' +
        '<span class="qa-item-title">' + esc(r.title) + '</span>' +
        (r.law ? '<span class="qa-item-law">' + esc(r.law) + '</span>' : '') +
        '</div><span class="qa-item-arrow">›</span></a>';
}).join('\n');

const cats = [];
boardList.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });

const boardHtml = fill(fs.readFileSync(path.join(TPL_DIR, 'board.html'), 'utf8'), {
    SITE: SITE,
    COUNT: String(boardList.length),
    CATEGORY_OPTIONS: cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('\n                    '),
    ROWS: rowsHtml
});
fs.writeFileSync(path.join(ROOT, 'qa-board.html'), boardHtml);

/* ===== 4. 검색용 색인 ===== */
const index = items.map(function (it) {
    return {
        u: 'qa/' + it.slug + '.html',
        s: plain([it.title, it.category, it.lawRef, it.question, it.answer, it.expert].join(' ')).toLowerCase()
    };
});
fs.writeFileSync(path.join(OUT_DIR, 'search-index.json'), JSON.stringify(index));

/* ===== 4-1. 질의회신 검색 페이지용 공개 목록 (qa/published.js) ===== */
const published = {};
items.forEach(function (it) { published[it.varName + ':' + it.id] = 'qa/' + it.slug + '.html'; });
fs.writeFileSync(path.join(OUT_DIR, 'published.js'),
    '/* 자동 생성 파일: 공개된 전문가 해설 목록 */\nvar qaPublished = ' + JSON.stringify(published) + ';\n');

/* ===== 5. sitemap-qa.xml ===== */
const urls = [SITE + '/qa-board.html'].concat(items.map(function (it) { return SITE + '/qa/' + it.slug + '.html'; }));
fs.writeFileSync(path.join(ROOT, 'sitemap-qa.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(function (u, i) {
        return '  <url><loc>' + u + '</loc>' + (i === 0 ? '<lastmod>' + TODAY + '</lastmod>' : '<lastmod>' + items[i - 1].pub + '</lastmod>') + '</url>';
    }).join('\n') +
    '\n</urlset>\n');

console.log('\n✅ 완료: 상세 페이지 ' + items.length + '건, 목록 ' + boardList.length + '건, sitemap-qa.xml 갱신 (공개 대기 ' + waiting + '건)');
