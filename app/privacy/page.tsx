import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "개인정보처리방침 | BIDAP",
  description: "비답(BIDAP) 서비스의 개인정보 수집, 이용, 보관 및 삭제에 관한 안내입니다.",
};

const EFFECTIVE_DATE = "2026년 8월 9일";

const sections = [
  { id: "purpose", label: "1. 처리 목적" },
  { id: "items", label: "2. 처리 항목 및 보유기간" },
  { id: "sharing", label: "3. 제3자 제공" },
  { id: "processors", label: "4. 처리위탁 및 국외 이전" },
  { id: "deletion", label: "5. 파기 절차" },
  { id: "rights", label: "6. 이용자 권리와 삭제 요청" },
  { id: "automatic", label: "7. 자동 수집 정보" },
  { id: "security", label: "8. 안전성 확보조치" },
  { id: "children", label: "9. 아동의 개인정보" },
  { id: "officer", label: "10. 보호책임자 및 문의" },
  { id: "remedies", label: "11. 권익침해 구제" },
  { id: "changes", label: "12. 방침 변경" },
];

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-6 border-l-4 border-[#214832] pl-3 text-lg font-black text-[#17201b]">
      {children}
    </h2>
  );
}

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#f7f8f4] px-4 py-6 text-[#17201b] sm:px-6 sm:py-10">
      <article className="mx-auto max-w-4xl">
        <header className="border border-[#cfd7cc] bg-[#214832] p-6 text-white shadow-sm sm:p-9">
          <p className="text-xs font-black tracking-[0.18em] text-[#dcebdc]">BIDAP PRIVACY POLICY</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">개인정보처리방침</h1>
          <p className="mt-4 max-w-2xl text-sm font-semibold leading-7 text-white/85">
            스텍시스(이하 “운영자”)는 비답(BIDAP) 이용자의 개인정보를 중요하게 생각하며,
            개인정보 보호법 등 관련 법령을 준수합니다.
          </p>
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-xs font-bold text-white/80">
            <span>시행일: {EFFECTIVE_DATE}</span>
            <span>운영자: 스텍시스</span>
          </div>
        </header>

        <div className="mt-4 grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start">
          <nav className="border border-[#cfd7cc] bg-white p-4 lg:sticky lg:top-4" aria-label="개인정보처리방침 목차">
            <p className="mb-3 text-xs font-black text-[#214832]">목차</p>
            <ol className="grid gap-2 text-xs font-bold text-[#566158]">
              {sections.map((section) => (
                <li key={section.id}>
                  <a className="hover:text-[#214832] hover:underline" href={`#${section.id}`}>
                    {section.label}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="grid gap-4">
            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="purpose">1. 개인정보의 처리 목적</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                운영자는 회원 식별과 로그인, 정답지 생성·저장, OMR 채점과 학습 진도 제공, 공유 정답지와
                스터디룸 운영, 부정 이용 방지, 문의 대응, 서비스 품질 분석을 위해 필요한 범위에서 개인정보를 처리합니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="items">2. 처리하는 개인정보 항목 및 보유기간</SectionTitle>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs leading-6">
                  <thead>
                    <tr className="bg-[#eef6e9] text-[#214832]">
                      <th className="border border-[#cfd7cc] p-3 font-black">구분</th>
                      <th className="border border-[#cfd7cc] p-3 font-black">처리 항목</th>
                      <th className="border border-[#cfd7cc] p-3 font-black">보유기간</th>
                    </tr>
                  </thead>
                  <tbody className="font-semibold text-[#4f5a52]">
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">회원·인증</td>
                      <td className="border border-[#dfe4dc] p-3">Firebase UID, 이메일(구글 로그인 시), 닉네임, 계정 생성일</td>
                      <td className="border border-[#dfe4dc] p-3">회원 탈퇴 또는 삭제 요청 완료 시까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">학습 서비스</td>
                      <td className="border border-[#dfe4dc] p-3">정답지 제목·과목·정답·OCR 추출문자·배점, 이용자 답안, 점수, 오답 및 풀이 기록</td>
                      <td className="border border-[#dfe4dc] p-3">이용자가 삭제하거나 계정 삭제 시까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">공유·스터디룸</td>
                      <td className="border border-[#dfe4dc] p-3">공유 토큰, 조회·풀이 여부, 신고 사유, 방 이름·역할·참여 및 시험 기록</td>
                      <td className="border border-[#dfe4dc] p-3">해당 콘텐츠·방 삭제 또는 계정 삭제 시까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">AI 스캔</td>
                      <td className="border border-[#dfe4dc] p-3">이용자가 선택한 문제지·해설지 이미지와 추출 결과</td>
                      <td className="border border-[#dfe4dc] p-3">이미지는 분석 요청 처리에만 사용하며 운영자 서버에 원본 파일로 저장하지 않음. 추출 결과는 정답지 삭제 또는 계정 삭제 시까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">자동 생성 정보</td>
                      <td className="border border-[#dfe4dc] p-3">IP 주소, 접속일시, 브라우저·기기 정보, 쿠키·분석 식별자, 이용 이벤트</td>
                      <td className="border border-[#dfe4dc] p-3">보안 로그는 공급자 정책에 따른 기간, 분석 정보는 최대 14개월</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs font-semibold leading-6 text-[#667067]">
                법령에 따라 보존할 의무가 있는 경우에는 해당 법령에서 정한 기간 동안 분리하여 보관한 후 파기합니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="sharing">3. 개인정보의 제3자 제공</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                운영자는 이용자의 개인정보를 위 처리 목적 범위 안에서만 사용하며, 이용자의 별도 동의가 있거나
                법령에 근거가 있는 경우를 제외하고 제3자에게 제공하지 않습니다. 이용자가 정답지나 그룹을 공개하면
                닉네임 또는 이메일, 정답지 내용과 학습 관련 정보가 다른 이용자에게 표시될 수 있습니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="processors">4. 개인정보 처리위탁 및 국외 이전</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                서비스 제공을 위해 다음 사업자의 국외 클라우드 인프라로 정보가 암호화된 네트워크를 통해 전송될 수 있습니다.
                이용자는 서비스 이용을 중단하고 삭제를 요청하여 이전을 거부할 수 있으나, 이 경우 일부 또는 전체 기능 이용이 어렵습니다.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs leading-6">
                  <thead>
                    <tr className="bg-[#eef6e9] text-[#214832]">
                      <th className="border border-[#cfd7cc] p-3 font-black">수탁자·이전받는 자</th>
                      <th className="border border-[#cfd7cc] p-3 font-black">국가</th>
                      <th className="border border-[#cfd7cc] p-3 font-black">목적 및 항목</th>
                      <th className="border border-[#cfd7cc] p-3 font-black">시점·방법·보유기간</th>
                    </tr>
                  </thead>
                  <tbody className="font-semibold text-[#4f5a52]">
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">Google LLC</td>
                      <td className="border border-[#dfe4dc] p-3">미국 등 Google 인프라 운영 국가</td>
                      <td className="border border-[#dfe4dc] p-3">Firebase 인증, Google Analytics, Gemini AI 이미지 분석: UID·이메일·접속 및 이용 정보·선택한 이미지</td>
                      <td className="border border-[#dfe4dc] p-3">로그인·접속·AI 분석 시 암호화 전송, 계정 삭제·설정된 보유기간 또는 공급자 정책에 따른 기간까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">Neon, Inc.</td>
                      <td className="border border-[#dfe4dc] p-3">미국 및 계약된 데이터베이스 리전</td>
                      <td className="border border-[#dfe4dc] p-3">데이터베이스 호스팅: 회원 식별정보와 정답지·학습·공유·스터디룸 정보</td>
                      <td className="border border-[#dfe4dc] p-3">서비스 저장·조회 시 암호화 전송, 이용자가 삭제하거나 계정 삭제 시까지</td>
                    </tr>
                    <tr>
                      <td className="border border-[#dfe4dc] p-3 font-black text-[#17201b]">Netlify, Inc.</td>
                      <td className="border border-[#dfe4dc] p-3">미국 등 글로벌 인프라 운영 국가</td>
                      <td className="border border-[#dfe4dc] p-3">웹 호스팅·보안·접속 처리: IP 주소, 요청 정보, 브라우저·기기 정보</td>
                      <td className="border border-[#dfe4dc] p-3">웹 접속 시 암호화 전송, 보안 및 서비스 운영에 필요한 공급자 정책상 기간까지</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="deletion">5. 개인정보의 파기 절차 및 방법</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                보유기간이 끝나거나 처리 목적이 달성된 개인정보는 지체 없이 파기합니다. 전자적 파일은 복구하기 어려운
                방법으로 삭제하고, 종이 문서가 발생한 경우에는 분쇄 또는 소각합니다. 법령상 보존이 필요한 정보는 별도
                저장공간에 분리하여 해당 기간 동안만 보관합니다.
              </p>
            </section>

            <section className="border-2 border-[#214832] bg-[#f3fbef] p-5 sm:p-7">
              <SectionTitle id="rights">6. 이용자의 권리와 계정·데이터 삭제 요청</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#405047]">
                이용자는 자신의 개인정보에 대한 열람, 정정, 삭제, 처리정지 및 동의 철회를 요청할 수 있습니다.
                계정과 연결된 모든 서비스 데이터 삭제를 원하면 아래 이메일로 요청해 주세요.
              </p>
              <div className="mt-4 border border-[#b8d9b2] bg-white p-4">
                <p className="text-xs font-black text-[#214832]">삭제 요청 방법</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm font-semibold leading-6 text-[#4f5a52]">
                  <li>제목에 “BIDAP 계정 삭제 요청”을 적습니다.</li>
                  <li>로그인에 사용한 이메일과 삭제 범위를 적어 보냅니다.</li>
                  <li>본인 확인 후 계정 및 연결 데이터를 지체 없이 삭제하고 결과를 회신합니다.</li>
                </ol>
                <a
                  href="mailto:hwanghj09@naver.com?subject=BIDAP%20계정%20삭제%20요청"
                  className="mt-4 inline-flex min-h-11 items-center border border-[#214832] bg-[#214832] px-4 text-sm font-black text-white hover:bg-[#173624]"
                >
                  hwanghj09@naver.com으로 삭제 요청
                </a>
              </div>
              <p className="mt-3 text-xs font-semibold leading-6 text-[#667067]">
                법정대리인은 만 14세 미만 아동을 대신하여 같은 권리를 행사할 수 있습니다. 본인 또는 대리인 확인을 위해
                필요한 최소한의 정보를 요청할 수 있습니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="automatic">7. 자동으로 수집되는 정보와 거부 방법</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                서비스는 로그인 유지, 보안, 이용 통계와 품질 개선을 위해 쿠키 또는 유사 기술을 사용할 수 있습니다.
                이용자는 브라우저 설정에서 쿠키 저장을 차단하거나 삭제할 수 있습니다. 다만 인증 쿠키를 차단하면 로그인과
                일부 기능이 정상적으로 작동하지 않을 수 있습니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="security">8. 개인정보의 안전성 확보조치</SectionTitle>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-sm font-semibold leading-7 text-[#4f5a52]">
                <li>전송 구간 암호화(HTTPS) 및 인증 기반 접근 통제</li>
                <li>운영 권한 최소화와 관리자 접근 제한</li>
                <li>서비스 데이터와 비밀키의 분리 보관</li>
                <li>보안 업데이트 및 비정상 접근 점검</li>
              </ul>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="children">9. 만 14세 미만 아동의 개인정보</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                만 14세 미만 이용자는 법정대리인의 동의를 받아 서비스를 이용해야 합니다. 법정대리인은 아동의 개인정보
                열람·정정·삭제·처리정지를 요청할 수 있으며, 운영자는 필요한 경우 법정대리인 동의 여부를 확인할 수 있습니다.
              </p>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="officer">10. 개인정보 보호책임자 및 문의처</SectionTitle>
              <dl className="mt-4 grid grid-cols-[110px_minmax(0,1fr)] border border-[#dfe4dc] text-sm">
                <dt className="border-b border-r border-[#dfe4dc] bg-[#f7f8f4] p-3 font-black">운영자</dt>
                <dd className="border-b border-[#dfe4dc] p-3 font-semibold">스텍시스</dd>
                <dt className="border-r border-[#dfe4dc] bg-[#f7f8f4] p-3 font-black">이메일</dt>
                <dd className="p-3 font-semibold">
                  <a className="text-[#214832] underline underline-offset-4" href="mailto:hwanghj09@naver.com">
                    hwanghj09@naver.com
                  </a>
                </dd>
              </dl>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="remedies">11. 개인정보 권익침해 구제방법</SectionTitle>
              <ul className="mt-4 space-y-2 text-sm font-semibold leading-7 text-[#4f5a52]">
                <li>개인정보침해 신고센터: 국번 없이 118, privacy.kisa.or.kr</li>
                <li>개인정보 분쟁조정위원회: 1833-6972, kopico.go.kr</li>
                <li>대검찰청: 국번 없이 1301, spo.go.kr</li>
                <li>경찰청: 국번 없이 182, ecrm.police.go.kr</li>
              </ul>
            </section>

            <section className="border border-[#cfd7cc] bg-white p-5 sm:p-7">
              <SectionTitle id="changes">12. 개인정보처리방침의 변경</SectionTitle>
              <p className="mt-4 text-sm font-semibold leading-7 text-[#4f5a52]">
                이 방침의 내용이 변경되는 경우 시행 전에 서비스 화면을 통해 알립니다. 이용자 권리에 중대한 변경이 있는
                경우에는 충분한 기간을 두고 알리겠습니다. 현재 방침의 시행일은 {EFFECTIVE_DATE}입니다.
              </p>
            </section>

            <footer className="flex flex-wrap items-center justify-between gap-3 border border-[#cfd7cc] bg-white p-4 text-xs font-bold text-[#667067]">
              <span>© {new Date().getFullYear()} 스텍시스 · BIDAP</span>
              <Link href="/" className="text-[#214832] underline underline-offset-4">
                비답으로 돌아가기
              </Link>
            </footer>
          </div>
        </div>
      </article>
    </main>
  );
}
