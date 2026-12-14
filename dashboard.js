// 대시보드 로직 (dashboard.js)
const STORAGE_KEY = 'mansion_students_data';
const HIDDEN_KEY = 'mansion_hidden_students';

// 데이터 초기화
let studentsData = JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
let hiddenStudents = JSON.parse(localStorage.getItem(HIDDEN_KEY)) || {};
let currentFilter = 'all';
let currentSort = 'desc'; // 기본값: 최신 활동순
let currentSelectedStudentId = null;

// 차트 인스턴스 저장용 변수
let levelChartInstance = null;
let typeChartInstance = null;

// Chart.js 기본 스타일 (다크모드 - CDN 차단 시에도 대시보드가 멈추지 않도록 방어)
if (typeof Chart !== 'undefined') {
    Chart.defaults.color = '#e0e0e0';
    Chart.defaults.font.family = "'Noto Serif KR', serif";
}

// 요소 가져오기
const tbody = document.getElementById('student-table-body');
const classFilter = document.getElementById('classFilter');
const btnRefresh = document.getElementById('btnRefresh');
const btnResetAll = document.getElementById('btnResetAll');
const modal = document.getElementById('detailModal');
const closeModal = document.getElementById('closeModal');
const btnDeleteStudent = document.getElementById('btnDeleteStudent');

function saveData() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(studentsData));
}

function saveHidden() {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hiddenStudents));
}

function isStudentCompleted(s) {
    if (!s) return false;
    let floorNum = parseInt(s.floor) || 0;
    let hasHouseName = !!(s.houseName && s.houseName.toString().trim() !== '' && s.houseName.toString().trim() !== '-');
    return floorNum >= 8 || (floorNum >= 7 && hasHouseName);
}

function getVisibleStudents() {
    return (Array.isArray(studentsData) ? studentsData : []).filter(s => {
        if (!s || (!s.name && !s.classNum)) return false;
        if (s.houseType === '초기화됨' || (s.reflection && s.reflection.toString().includes('[RESET_SIGNAL:'))) return false;
        let hiddenTs = hiddenStudents[s.id];
        if (hiddenTs && hiddenTs === (s.timestamp || 'deleted')) return false;
        return true;
    });
}

function updateClassFilterOptions(visibleList) {
    if (!classFilter) return;
    let classes = [...new Set(visibleList.map(s => (s.classNum ?? '').toString().trim()).filter(Boolean))];
    classes.sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0));
    let prev = currentFilter;
    classFilter.innerHTML = '<option value="all">전체 반 보기</option>';
    classes.forEach(cls => {
        let opt = document.createElement('option');
        opt.value = cls;
        opt.textContent = cls + '반';
        classFilter.appendChild(opt);
    });
    if (prev !== 'all' && classes.includes(prev)) {
        classFilter.value = prev;
    } else {
        currentFilter = 'all';
        classFilter.value = 'all';
    }
}

function getFilteredStudents() {
    let visible = getVisibleStudents();
    if (currentFilter !== 'all') {
        return visible.filter(s => (s.classNum ?? '').toString().trim() === currentFilter);
    }
    return visible.slice();
}

const DB_URL = "https://script.google.com/macros/s/AKfycbypf5yiMywSxdVrgSyweD7SXbIDGVNklTcYvRIxl_Xh_C3x8P--fPF5ar5ylxbYa43w/exec";

function renderTable() {
    const syncStatusEl = document.getElementById('sync-status');
    if (syncStatusEl) syncStatusEl.textContent = '🔄 불러오는 중...';

    fetch(DB_URL + '?t=' + Date.now(), { cache: 'no-store' })
        .then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        })
        .then(data => {
            studentsData = Array.isArray(data) ? data.filter(s => s && (s.name || s.classNum)) : [];
            saveData();
            updateDashboardUI();
            if (syncStatusEl) {
                const now = new Date().toLocaleTimeString('ko-KR');
                syncStatusEl.textContent = `🟢 실시간 연동 중 (${now} 갱신)`;
                syncStatusEl.style.color = '#34d399';
            }
        })
        .catch(err => {
            console.error('DB 연동 에러:', err);
            if (syncStatusEl) {
                syncStatusEl.textContent = '🔴 시트 연결 지연 (재시도 중...)';
                syncStatusEl.style.color = '#f87171';
            }
            // 에러 시 로컬 데이터라도 표시
            updateDashboardUI();
        });
}

function updateDashboardUI() {
    let visible = getVisibleStudents();
    updateClassFilterOptions(visible);
    let filtered = getFilteredStudents();
    
    // 통계 업데이트
    document.getElementById('stat-total').textContent = filtered.length + '명';
    let completed = filtered.filter(s => isStudentCompleted(s)).length;
    let compRate = filtered.length > 0 ? Math.round((completed / filtered.length) * 100) : 0;
    document.getElementById('stat-completion').textContent = compRate + '%';
    
    let levelA = filtered.filter(s => s.level === 'A').length;
    let levelARate = filtered.length > 0 ? Math.round((levelA / filtered.length) * 100) : 0;
    document.getElementById('stat-level-a').textContent = levelARate + '%';
    
    // 정렬 로직 적용
    if (currentSort === 'desc') {
        filtered.sort((a,b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
    } else if (currentSort === 'asc') {
        filtered.sort((a,b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
    } else if (currentSort === 'num') {
        filtered.sort((a,b) => {
            let ca = parseInt(a.classNum) || 0, cb = parseInt(b.classNum) || 0;
            if(ca !== cb) return ca - cb;
            return (parseInt(a.studentNum) || 0) - (parseInt(b.studentNum) || 0);
        });
    }
    
    // 차트 업데이트 호출
    updateCharts(filtered);
    
    tbody.innerHTML = '';
    
    if(filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8">데이터가 없습니다.</td></tr>';
        return;
    }
    
    filtered.forEach(s => {
        let tr = document.createElement('tr');
        
        // 진행도 바
        let floorNum = parseInt(s.floor) || 0;
        let done = isStudentCompleted(s);
        let isPenthouse = (s.floor === 'penthouse' || floorNum === 7);
        let isRoof = (s.floor === 'roof' || floorNum === 6);
        let progressPercent = done ? 100 : (isPenthouse ? 90 : (isRoof ? 80 : Math.min((floorNum / 7) * 100, 75)));
        let progressText = done ? '엔딩 완료' : (isPenthouse ? '마지막 공간 진행 중' : (isRoof ? '옥상(6층) 진행 중' : (floorNum || 1) + '층 진행 중'));
        
        let progressHtml = `
            <div>${progressText}</div>
            <div class="progress-bar"><div class="progress-fill" style="width:${progressPercent}%"></div></div>
        `;
        
        let levelBadge = `<span class="badge ${s.level || 'C'}">${s.level || 'C'} 수준</span>`;
        
        tr.innerHTML = `
            <td>${s.classNum ?? '-'}반</td>
            <td>${s.studentNum ?? '-'}번</td>
            <td>
                <div style="display:inline-flex; align-items:center; gap:8px; justify-content:center;">
                    <strong>${s.name || '-'}</strong>
                    <button class="btn-reset-student danger" data-id="${s.id}" title="이 학생 기기 기록 초기화" style="padding:4px 8px; font-size:0.75rem; border-radius:6px;">🔄 초기화</button>
                </div>
            </td>
            <td>${progressHtml}</td>
            <td>${levelBadge}</td>
            <td>${s.houseType || '진행중'}</td>
            <td>${s.houseName || '-'}</td>
            <td><button class="btn-detail" data-id="${s.id}">상세 보기</button></td>
        `;
        tbody.appendChild(tr);
    });
    
    // 상세 보기 이벤트 연결
    document.querySelectorAll('.btn-detail').forEach(btn => {
        btn.addEventListener('click', function() {
            showDetail(this.getAttribute('data-id'));
        });
    });

    // 학생 개별 기록 초기화 이벤트 연결 (원격 기기 + 현재 기기 동시 초기화)
    document.querySelectorAll('.btn-reset-student').forEach(btn => {
        btn.addEventListener('click', function() {
            resetStudentRecord(this.getAttribute('data-id'));
        });
    });
}

function resetStudentRecord(id) {
    let student = getVisibleStudents().find(s => s.id === id);
    if (!student) return;
    if (!confirm(`⚠️ ${student.classNum}반 ${student.studentNum}번 ${student.name} 학생의 기록을 초기화하시겠습니까?\n\n확인 시 대시보드와 해당 학생의 기기(태블릿/PC)에서 기록이 초기화됩니다.`)) {
        return;
    }

    let resetTime = Date.now();
    let payload = {
        id: student.id,
        classNum: student.classNum,
        studentNum: student.studentNum,
        name: student.name,
        floor: 0,
        level: 'C',
        houseType: '초기화됨',
        houseName: '',
        reflection: '[RESET_SIGNAL:' + resetTime + ']'
    };

    // 1. 구글 시트에 초기화 신호 전송 (학생 기기가 감지해 자동 초기화)
    fetch(DB_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
    }).catch(err => console.error('초기화 신호 전송 에러:', err));

    // 2. 현재 같은 기기라면 즉시 로컬 저장소(mansionState)도 초기화
    try {
        let localRaw = localStorage.getItem('mansionState');
        if (localRaw) {
            let localState = JSON.parse(localRaw);
            let localId = localState.classNum + '_' + localState.studentNum + '_' + localState.playerName;
            if (localId === student.id) {
                localStorage.removeItem('mansionState');
            }
        }
    } catch (e) {}

    // 3. 대시보드 화면에서 즉시 반영
    studentsData = studentsData.map(s => s.id === student.id ? Object.assign({}, s, payload) : s);
    saveData();
    updateDashboardUI();
    alert(`✅ ${student.classNum}반 ${student.studentNum}번 ${student.name} 학생의 기록이 초기화되었습니다!\n(학생 기기에도 자동으로 초기화가 적용됩니다.)`);
}

function extractBlueprintCode(reflection) {
    if (!reflection) return null;
    let m = reflection.toString().match(/도면:([A-Z]+)/);
    return m ? m[1] : null;
}

function showDetail(id) {
    let student = getVisibleStudents().find(s => s.id === id);
    if(!student) return;
    
    currentSelectedStudentId = id;
    document.getElementById('modal-title').textContent = `${student.classNum}반 ${student.studentNum}번 ${student.name} 리포트`;
    
    let floorNum = parseInt(student.floor) || 0;
    let locationText = isStudentCompleted(student)
        ? '미스터리 맨션 클리어'
        : (student.floor === 'penthouse' || floorNum === 7 ? '마지막 공간 진행 중' : (student.floor === 'roof' || floorNum === 6 ? '옥상(6층)' : (floorNum || 1) + '층'));

    let blueprintCode = extractBlueprintCode(student.reflection);
    let blueprintHtml = blueprintCode ? `
        <div style="margin-top:15px; text-align:center; background:rgba(0,0,0,0.35); padding:12px; border-radius:10px; border:1px solid rgba(212,175,55,0.35);">
            <p style="color:#fcd34d; font-size:0.9rem; margin-bottom:8px;"><strong>📐 완성한 도면 이미지 (${blueprintCode})</strong></p>
            <img src="${blueprintCode}.png" alt="${blueprintCode} 도면" style="max-width:100%; max-height:220px; border-radius:8px; object-fit:contain;">
        </div>
    ` : '';

    let html = `
        <p><strong>현재 위치:</strong> ${locationText}</p>
        <p><strong>성취 수준:</strong> <span class="badge ${student.level || 'C'}">${student.level || 'C'} 수준</span></p>
        <hr style="border:0; border-top:1px solid #333; margin:15px 0;">
        <p><strong>진단된 주거 유형:</strong> <span style="color:gold;">${student.houseType || '진행중'}</span></p>
        <p><strong>설계한 집 이름:</strong> ${student.houseName || '-'}</p>
        ${blueprintHtml}
        <div style="background:rgba(255,255,255,0.05); padding:15px; border-radius:8px; margin-top:15px;">
            <p style="color:gold; margin-bottom:5px;"><strong>💬 활동후 느낀 점 / 알게된 점:</strong></p>
            <p style="white-space:pre-line;">${student.reflection || '내용 없음'}</p>
        </div>

        <div style="margin-top:15px; text-align:center;">
            <button onclick="downloadTeacherReportCard()" style="margin:0 auto; background:linear-gradient(135deg,#d4af37,#f59e0b); color:#000; border:none; padding:10px 20px; border-radius:8px; font-weight:bold;">📸 주관식 답 + 도면 이미지(PNG) 저장</button>
        </div>
        
        <div style="background:rgba(76, 175, 80, 0.05); padding:15px; border-radius:8px; margin-top:15px; border:1px solid rgba(76, 175, 80, 0.4);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <p style="color:#4caf50; margin:0;"><strong>✨ AI 과세특 초안 (자동 생성)</strong></p>
                <button onclick="copySeTeuk()" style="background:#4caf50; color:white; border:none; padding:5px 12px; border-radius:4px; font-size:0.85rem; font-weight:bold;">📝 복사하기</button>
            </div>
            <textarea id="autoSeTeuk" style="width:100%; height:120px; background:#121212; color:#e0e0e0; border:1px solid #333; padding:10px; border-radius:5px; font-family:inherit; line-height:1.5; resize:vertical;">${generateSeTeuk(student)}</textarea>
            <p style="font-size:0.75rem; color:#888; margin-top:8px;">※ 학생의 진행 데이터와 느낀 점을 바탕으로 자동 조합된 문구입니다. 선생님의 판단에 따라 수정해서 사용하세요!</p>
        </div>

        <p style="font-size:0.8rem; color:#888; margin-top:15px; text-align:right;">마지막 업데이트: ${student.timestamp || '-'}</p>
    `;
    
    document.getElementById('modal-body').innerHTML = html;
    modal.style.display = 'flex';
}

window.downloadTeacherReportCard = function() {
    let student = getVisibleStudents().find(s => s.id === currentSelectedStudentId);
    if (!student) return;

    const canvas = document.createElement('canvas');
    const W = 1080, H = 1480;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    function drawRoundedRect(x, y, w, h, r, fill, stroke) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
    }

    function drawWrappedText(text, x, y, maxWidth, lineHeight, maxLines) {
        let str = (text || '내용 없음').toString().replace(/\r?\n/g, ' ');
        let line = '', lines = [];
        for (let i = 0; i < str.length; i++) {
            let testLine = line + str[i];
            if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
                lines.push(line);
                line = str[i];
                if (lines.length >= maxLines - 1) break;
            } else {
                line = testLine;
            }
        }
        if (line) {
            if (lines.length === maxLines - 1 && str.length > lines.join('').length + line.length) {
                line = line.slice(0, -1) + '…';
            }
            lines.push(line);
        }
        lines.forEach((l, idx) => ctx.fillText(l, x, y + idx * lineHeight));
    }

    let rawRef = (student.reflection || '').split('[트래킹 로그]')[0].trim();
    let spaceRef = rawRef;
    let reasonRef = '내용 없음';
    if (rawRef.includes('| 이름 이유:')) {
        let parts = rawRef.split('| 이름 이유:');
        spaceRef = parts[0].replace('공간 소감:', '').trim() || '내용 없음';
        reasonRef = parts[1].trim() || '내용 없음';
    } else if (rawRef.startsWith('공간 소감:')) {
        spaceRef = rawRef.replace('공간 소감:', '').trim() || '내용 없음';
    }

    let blueprintCode = extractBlueprintCode(student.reflection);

    function renderCard(blueprintImg) {
        let grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(0.5, '#1e293b');
        grad.addColorStop(1, '#090d16');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        drawRoundedRect(36, 36, W - 72, H - 72, 28, null, 'rgba(212, 175, 55, 0.75)');
        drawRoundedRect(48, 48, W - 96, H - 96, 22, null, 'rgba(212, 175, 55, 0.25)');

        ctx.textAlign = 'center';
        ctx.fillStyle = '#d4af37';
        ctx.font = 'bold 48px "Noto Sans KR", sans-serif';
        ctx.fillText('🏡 미스터리 맨션 학생 리포트', W / 2, 128);

        let studentLabel = `${student.classNum || '-'}반 ${student.studentNum || '-'}번 ${student.name || '-'}  (${student.level || 'C'} 수준)`;
        drawRoundedRect(200, 155, W - 400, 58, 29, 'rgba(212, 175, 55, 0.16)', '#d4af37');
        ctx.fillStyle = '#fef3c7';
        ctx.font = 'bold 30px "Noto Sans KR", sans-serif';
        ctx.fillText(studentLabel, W / 2, 195);

        let imgBoxY = 240, imgBoxH = 420;
        drawRoundedRect(80, imgBoxY, W - 160, imgBoxH, 20, 'rgba(0, 0, 0, 0.45)', 'rgba(212, 175, 55, 0.45)');
        if (blueprintImg) {
            let pad = 16;
            let maxW = (W - 160) - pad * 2;
            let maxH = imgBoxH - pad * 2;
            let ratio = Math.min(maxW / blueprintImg.width, maxH / blueprintImg.height);
            let dw = blueprintImg.width * ratio;
            let dh = blueprintImg.height * ratio;
            ctx.drawImage(blueprintImg, (W - dw) / 2, imgBoxY + (imgBoxH - dh) / 2, dw, dh);
        } else {
            ctx.fillStyle = '#94a3b8';
            ctx.font = '28px "Noto Sans KR", sans-serif';
            ctx.fillText(blueprintCode ? `도면 코드: ${blueprintCode}` : '도면 이미지 정보 없음', W / 2, imgBoxY + imgBoxH / 2 + 10);
        }

        drawRoundedRect(80, 690, W - 160, 170, 20, 'rgba(255, 255, 255, 0.05)', 'rgba(212, 175, 55, 0.4)');
        ctx.textAlign = 'center';
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 24px "Noto Sans KR", sans-serif';
        ctx.fillText('진단된 주거 유형  /  설계한 내 집 이름', W / 2, 735);
        ctx.fillStyle = '#fcd34d';
        ctx.font = 'bold 34px "Noto Sans KR", sans-serif';
        ctx.fillText(student.houseType || '진행중', W / 2, 785);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 36px "Noto Sans KR", sans-serif';
        ctx.fillText('"' + (student.houseName || '이름 미정') + '"', W / 2, 838);

        drawRoundedRect(80, 890, W - 160, 230, 20, 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.15)');
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fcd34d';
        ctx.font = 'bold 26px "Noto Sans KR", sans-serif';
        ctx.fillText('💬 나만의 공간을 찾은 소감', 115, 938);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = '24px "Noto Sans KR", sans-serif';
        drawWrappedText(spaceRef || '내용 없음', 115, 982, W - 230, 36, 4);

        drawRoundedRect(80, 1145, W - 160, 210, 20, 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.15)');
        ctx.fillStyle = '#fcd34d';
        ctx.font = 'bold 26px "Noto Sans KR", sans-serif';
        ctx.fillText('🏷️ 집 이름을 지은 이유', 115, 1193);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = '24px "Noto Sans KR", sans-serif';
        drawWrappedText(reasonRef, 115, 1237, W - 230, 36, 3);

        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(212, 175, 55, 0.8)';
        ctx.font = 'italic 22px "Noto Sans KR", sans-serif';
        ctx.fillText('— 미스터리 맨션 과정중심평가 리포트 —', W / 2, 1412);

        const link = document.createElement('a');
        link.download = `미스터리맨션_${student.classNum || ''}반_${student.studentNum || ''}번_${student.name || '학생'}.png`;
        link.href = canvas.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    if (blueprintCode) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => renderCard(img);
        img.onerror = () => renderCard(null);
        img.src = blueprintCode + '.png';
    } else {
        renderCard(null);
    }
};

// 이벤트 리스너 설정
classFilter.addEventListener('change', (e) => { currentFilter = e.target.value; updateDashboardUI(); });
const sortOrder = document.getElementById('sortOrder');
if (sortOrder) sortOrder.addEventListener('change', (e) => { currentSort = e.target.value; updateDashboardUI(); });

const btnToggleCharts = document.getElementById('btnToggleCharts');
const chartsContainer = document.getElementById('chartsContainer');
if (btnToggleCharts && chartsContainer) {
    btnToggleCharts.addEventListener('click', () => {
        if (chartsContainer.style.display === 'none') {
            chartsContainer.style.display = 'grid';
            btnToggleCharts.textContent = '📊 통계 차트 숨기기';
            updateCharts(getFilteredStudents());
        } else {
            chartsContainer.style.display = 'none';
            btnToggleCharts.textContent = '📊 통계 차트 보기';
        }
    });
}

btnRefresh.addEventListener('click', renderTable);

const btnExportExcel = document.getElementById('btnExportExcel');
if(btnExportExcel) {
    btnExportExcel.addEventListener('click', () => {
        let filtered = getFilteredStudents();
        if(filtered.length === 0) { alert('다운로드할 데이터가 없습니다.'); return; }
        
        let csvContent = "\uFEFF"; // BOM for Excel UTF-8
        csvContent += "반,번호,이름,진행도(층),성취수준,최종주거유형,설계한집이름,활동후느낀점,마지막업데이트\n";
        
        filtered.sort((a,b) => {
            let ca = parseInt(a.classNum) || 0, cb = parseInt(b.classNum) || 0;
            if(ca !== cb) return ca - cb;
            return (parseInt(a.studentNum) || 0) - (parseInt(b.studentNum) || 0);
        });

        filtered.forEach(s => {
            let reflection = s.reflection ? s.reflection.replace(/"/g, '""').replace(/\n/g, ' ') : '';
            let row = `${s.classNum},${s.studentNum},${s.name},${s.floor},${s.level},"${s.houseType || ''}","${s.houseName || ''}","${reflection}","${s.timestamp || ''}"`;
            csvContent += row + "\n";
        });
        
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.setAttribute("href", url);
        link.setAttribute("download", `미스터리맨션_결과_${new Date().toISOString().split('T')[0]}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    });
}

btnResetAll.addEventListener('click', () => {
    if(confirm('⚠️ 현재 대시보드에 표시된 모든 학생 기록을 화면에서 초기화하시겠습니까?\n(※ 구글 시트 원본 데이터는 시트에서 직접 행을 삭제해야 영구 삭제됩니다.)')) {
        getVisibleStudents().forEach(s => {
            hiddenStudents[s.id] = s.timestamp || 'deleted';
        });
        saveHidden();
        updateDashboardUI();
        alert('대시보드 화면이 초기화되었습니다. (새 활동이 들어오면 다시 표시됩니다.)');
    }
});

btnDeleteStudent.addEventListener('click', () => {
    if(!currentSelectedStudentId) return;
    if(confirm('이 학생의 기록을 대시보드 화면에서 숨김(삭제) 처리하시겠습니까?')) {
        let target = studentsData.find(s => s.id === currentSelectedStudentId);
        if (target) {
            hiddenStudents[target.id] = target.timestamp || 'deleted';
            saveHidden();
        }
        updateDashboardUI();
        modal.style.display = 'none';
    }
});

closeModal.addEventListener('click', () => { modal.style.display = 'none'; });
window.addEventListener('click', (e) => { if(e.target === modal) modal.style.display = 'none'; });

// 초기 렌더링 + 10초마다 자동 실시간 새로고침
renderTable();
setInterval(renderTable, 10000);

// --- AI 과세특 자동 생성 로직 ---
// ... (생략, 기존 코드 유지)

function generateSeTeuk(student) {
    if (!student) return "";
    let text = "";
    
    // 느낀점 추출 (트래킹 로그 분리)
    let rawRef = student.reflection || '';
    
    // '[트래킹 로그]' 문자열 앞부분만 진짜 학생의 소감으로 잘라냄
    let realRef = rawRef.split('[트래킹 로그]')[0].trim();
    
    // 따옴표 제거 및 불필요한 공백 제거
    let cleanRef = realRef.replace(/"/g, '').replace(/'/g, '').trim();
    
    // 내용이 비어있거나 '내용 없음'인 경우 hasRef를 false로 처리
    let hasRef = cleanRef.length > 3 && cleanRef !== '내용 없음' && cleanRef !== '내용없음';
    
    // 설계한 집 이름 및 주거 유형 예외 처리 ('미정'이나 '진행중'이면 자연스러운 일반 명사로 대체)
    let houseNameStr = (student.houseName && student.houseName.trim() !== '') ? `'${student.houseName}'` : '자신만의 개성 있는 주거 공간';
    let isTypeValid = student.houseType && student.houseType !== '미정' && student.houseType !== '진행중';
    let typeStr = isTypeValid ? `'${student.houseType}'` : '창의적인';

    // 성취 수준별 완전 차별화된 세특 템플릿 작성
    if (student.level === 'A' || isStudentCompleted(student)) {
        text += `주거 공간 설계 프로젝트인 '미스터리 맨션' 방탈출 활동에서 뛰어난 공간 지각력과 분석력을 발휘하여 모든 미션을 자기 주도적으로 완수함. `;
        if (isTypeValid) {
            text += `특히 각 주거 유형의 특징을 깊이 있게 이해하고, 이를 바탕으로 자신의 가치관을 반영한 ${typeStr} 주거 유형의 ${houseNameStr}을(를) 독창적으로 설계하여 발표함. `;
        } else {
            text += `자신의 라이프스타일을 반영하여 ${houseNameStr}을(를) 독창적으로 설계하는 등 우수한 문제 해결 능력을 보여줌. `;
        }
        
        if (hasRef) {
            text += `활동을 마치며 "${cleanRef}"라고 깊이 있게 성찰하는 모습을 통해, 주거 환경이 개인의 삶의 질과 행복에 미치는 영향을 종합적으로 통찰하는 성숙한 태도를 보여줌.`;
        } else {
            text += `이러한 과정을 통해 건강하고 쾌적한 주거 생활에 대한 확고한 가치관을 정립함.`;
        }
    } else if (student.level === 'B' || student.floor >= 4) {
        text += `주거 공간 설계 프로젝트인 '미스터리 맨션' 활동에 성실하게 참여하여 주거 공간의 다양한 구성 요소와 배치 원리를 잘 이해함. `;
        if (isTypeValid) {
            text += `주어진 문제 상황을 논리적으로 해결해 나가는 과정을 거쳐, ${typeStr} 유형의 특성을 살린 ${houseNameStr}을(를) 구상해냄. `;
        } else {
            text += `공간의 쓰임새를 고려하여 ${houseNameStr}을(를) 주도적으로 구상해냄. `;
        }
        
        if (hasRef) {
            text += `활동 후 "${cleanRef}"라고 소감을 밝히며, 주거 공간의 역할과 중요성에 대해 긍정적으로 인식하는 계기로 삼음.`;
        } else {
            text += `활동을 통해 미래 자신의 주거 공간에 대한 밑그림을 그려보고, 바람직한 주거 가치관을 형성하려는 노력이 돋보임.`;
        }
    } else {
        text += `주거 공간 설계 프로젝트인 '미스터리 맨션' 활동에서 주거 공간의 기본 개념과 올바른 동선 배치의 중요성을 학습하기 위해 끈기 있게 참여함. `;
        if (isTypeValid) {
            text += `다양한 주거 관련 과제를 수행하며 공간의 쓰임새와 가구 배치에 대한 이해도를 높였으며, ${typeStr} 성향을 바탕으로 ${houseNameStr}을(를) 설계해보는 경험을 함. `;
        } else {
            text += `다양한 주거 관련 과제들을 수행하며 ${houseNameStr}의 도면을 고민해보는 의미 있는 경험을 함. `;
        }
        
        if (hasRef) {
            text += `프로젝트 진행 중 "${cleanRef}"라고 느낀 점을 표현하며, 안전하고 편안한 주거 환경의 필요성을 깨달아가는 발전적인 태도를 보임.`;
        } else {
            text += `이 과정을 통해 주거가 단순히 머무는 곳을 넘어 삶의 질을 높이는 중요한 공간임을 인식하게 됨.`;
        }
    }

    return text;
}

// 전역 함수로 등록 (onclick 속성에서 접근 가능하도록)
window.copySeTeuk = function() {
    const textarea = document.getElementById("autoSeTeuk");
    textarea.select();
    textarea.setSelectionRange(0, 99999); // 모바일 호환성
    
    try {
        document.execCommand("copy");
        alert("📝 과세특 초안이 클립보드에 복사되었습니다!\n\n나이스(NEIS)나 한글 문서에 바로 붙여넣기(Ctrl+V) 하세요.");
    } catch(e) {
        alert("복사 기능이 지원되지 않는 브라우저입니다. 텍스트를 직접 복사해주세요.");
    }
};

// --- 차트 그리기 로직 ---
function updateCharts(data) {
    if (typeof Chart === 'undefined') return;
    const levelCounts = { A: 0, B: 0, C: 0 };
    const typeCounts = {};

    data.forEach(s => {
        // 성취 수준 카운트
        if (s.level && levelCounts[s.level] !== undefined) {
            levelCounts[s.level]++;
        }
        
        // 주거 유형 카운트
        let type = s.houseType || '미정';
        if(type === '미정') return; // 미정은 통계에서 제외할 수도 있음 (선택)
        if (typeCounts[type]) {
            typeCounts[type]++;
        } else {
            typeCounts[type] = 1;
        }
    });

    // 성취 수준 차트 갱신
    const ctxLevel = document.getElementById('levelChart').getContext('2d');
    if (levelChartInstance) levelChartInstance.destroy();
    
    levelChartInstance = new Chart(ctxLevel, {
        type: 'doughnut',
        data: {
            labels: ['A 수준', 'B 수준', 'C 수준'],
            datasets: [{
                data: [levelCounts.A, levelCounts.B, levelCounts.C],
                backgroundColor: [
                    'rgba(76, 175, 80, 0.7)', // A (초록)
                    'rgba(255, 152, 0, 0.7)', // B (주황)
                    'rgba(255, 82, 82, 0.7)'  // C (빨강)
                ],
                borderColor: ['#4caf50', '#ff9800', '#ff5252'],
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'right' }
            }
        }
    });

    // 주거 유형 차트 갱신
    const ctxType = document.getElementById('typeChart').getContext('2d');
    if (typeChartInstance) typeChartInstance.destroy();

    const typeLabels = Object.keys(typeCounts);
    const typeData = Object.values(typeCounts);
    
    // 색상 팔레트 (골드, 브라운 등 맨션 테마에 어울리는 색)
    const bgColors = [
        'rgba(179, 139, 89, 0.7)', 'rgba(212, 175, 55, 0.7)', 
        'rgba(139, 69, 19, 0.7)', 'rgba(205, 133, 63, 0.7)',
        'rgba(222, 184, 135, 0.7)'
    ];

    typeChartInstance = new Chart(ctxType, {
        type: 'pie',
        data: {
            labels: typeLabels,
            datasets: [{
                data: typeData,
                backgroundColor: bgColors.slice(0, typeLabels.length),
                borderColor: '#1a1a1a',
                borderWidth: 2
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'right' }
            }
        }
    });
}
