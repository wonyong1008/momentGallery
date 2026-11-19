# AWS 구성안과 예상 비용

조사일: 2026-11-18. **아직 아무 리소스도 만들지 않았고, 배포도 하지 않았습니다.** 유료 리소스 생성과 실제 배포는 사용자 승인 후에만 진행합니다.

> **2026-11-19 갱신 필요**: 이 문서는 DynamoDB 를 전제로 썼습니다. 이후 데이터베이스를 PostgreSQL 로 정했고(DECISIONS D-023) 이번 단계에서는 AWS 를 쓰지 않기로 했습니다(D-024). 배포를 다시 검토할 때 DB 항목을 RDS·Aurora Serverless 또는 컨테이너 호스팅 기준으로 다시 계산해야 합니다. 정적 파일·이미지 전송·실시간 통신에 대한 분석은 그대로 유효합니다.

> 아래 단가는 조사일 기준 AWS 공식 가격 페이지와 Price List API 값입니다. 가격과 무료 조건은 바뀌므로 배포 직전에 다시 확인해야 합니다. 예상 비용은 가정에 따른 추정치이며 견적이 아닙니다.

## 1. 무료 조건 요약 — "프리 티어는 영구 무료가 아니다"

- **2025-07-15 이후 만든 계정**: 가입 시 $100 크레딧 + 활동 5개 완료 시 최대 $100 추가. Free 플랜은 6개월 또는 크레딧 소진 중 먼저 오는 시점에 끝나며, 유료 플랜으로 올리기 전에는 과금되지 않지만 일부 서비스가 막힙니다. Paid 플랜은 크레딧을 가입 후 12개월까지 쓸 수 있습니다.
- **그 이전에 만든 계정**: 기존 프로그램(12개월 무료 + 단기 체험 + 상시 무료)이 유지됩니다.
- **상시 무료(Always Free)** 는 두 프로그램 모두에 있습니다. 이 프로젝트와 관련된 것: Lambda 월 100만 요청 + 40만 GB-초, DynamoDB 저장 25GB, CloudFront 월 1TB 전송 + 1,000만 요청, Cognito 월 1만 MAU(Lite·Essentials), 인터넷 전송 월 100GB(서비스·리전 합산).
- **12개월 한정**으로 표기된 것: API Gateway(HTTP·REST 각 100만 호출, WebSocket 100만 메시지 + 75만 연결-분), Amplify Hosting, S3 5GB, IoT Core, AppSync. 신규 계정에도 적용되는지는 공식 문서에서 확인하지 못했습니다(§6).

따라서 **계정을 언제 만들었는지에 따라 첫해 비용이 달라지고, 어느 경우든 1년 뒤에는 상시 무료 항목만 남습니다.** 아래 추정은 12개월 한정 혜택을 빼고 계산했습니다.

## 2. 단가 (us-east-1 / 서울 ap-northeast-2)

| 서비스 | 항목 | us-east-1 | 서울 |
| --- | --- | --- | --- |
| Lambda | 요청 100만 건 | $0.20 | 동일 |
| | GB-초 (arm64 / x86) | $0.0000133334 / $0.0000166667 | 동일 |
| API Gateway | HTTP API 100만 건 | $1.00 | $1.23 |
| | REST API 100만 건 | $3.50 | $3.50 |
| | WebSocket 메시지 100만 건 | $1.00 | $1.14 |
| | WebSocket 연결-분 100만 | $0.25 | $0.285 |
| DynamoDB 온디맨드 | 쓰기 100만 WRU | $0.625 | $0.68 |
| | 읽기 100만 RRU | $0.125 | $0.1355 |
| | 저장 GB-월 (25GB 초과분) | $0.25 | $0.27075 |
| S3 Standard | 저장 GB-월 | $0.023 | $0.025 |
| | PUT 1,000건 / GET 1,000건 | $0.005 / $0.0004 | $0.0045 / $0.00035 |
| | 인터넷 전송 GB | $0.09 | $0.126 |
| CloudFront (종량제) | 전송 GB (무료 1TB 초과분) | $0.085 (미국) | $0.120 (한국 권역) |
| | HTTPS 요청 1만 건 | $0.0100 | $0.0120 |
| Amplify Hosting | 빌드 분 / 저장 GB-월 / 전송 GB | $0.01 / $0.023 / $0.15 | 동일 |
| Cognito | MAU (Lite / Essentials, 1만 초과분) | $0.0055 / $0.015 | 미확인 |
| IoT Core | 연결-분 100만 / 메시지 100만 | $0.08 / $1.00 | $0.096 / $1.20 |
| AppSync Events | 작업 100만 / 연결-분 100만 | $1.00 / $0.08 | 동일 |
| Lightsail (Linux) | 0.5GB 플랜 (IPv4 포함 / IPv6 전용) | $5 / $3.50 월, 전송 1TB 포함 | 동일 |
| | 1GB 플랜 | $7 / $5 월, 전송 2TB 포함 | 동일 |
| EC2 t4g.nano | 온디맨드 시간당 (+ 공인 IPv4 $0.005/시간, EBS 별도) | $0.0042 | $0.0052 |

참고: DynamoDB 온디맨드는 2024-11-01 에 50% 인하되었습니다. DynamoDB 상시 무료의 25 WCU/RCU 는 프로비저닝 용량 기준이라 온디맨드 요청에는 적용되지 않고, 저장 25GB 만 적용됩니다. CloudFront 에는 정액 요금제(Free $0: 월 100만 요청·100GB, Pro $15, Business $200, Premium $1,000)도 있으나 Free 는 한도가 작고 "AWS 프리 티어를 쓰는 계정"은 대상이 아닙니다.

## 3. 권고 구성

| 역할 | 권고 | 이유 |
| --- | --- | --- |
| 정적 웹 + 이미지 전송 | S3 + CloudFront (종량제) | 전송 1TB 가 상시 무료. Amplify Hosting 은 전송 $0.15/GB 라 이미지가 많은 서비스에 불리 |
| API | Lambda(arm64) + API Gateway HTTP API | 요청이 적어 상시 무료 범위. REST API 보다 3.5배 저렴 |
| DB | DynamoDB 온디맨드 | 트래픽이 없으면 0원에 가깝고 저장 25GB 무료 |
| 이미지 저장 | S3 (사전 서명 URL 업로드, CloudFront 로 제공) | 서버를 거치지 않는 업로드 |
| 인증 | 미정 — Cognito Lite(1만 MAU 무료) 또는 직접 구현 | 1만 MAU 를 넘으면 Cognito 가 최대 비용 항목이 될 수 있음 |
| 실시간 | **소형 상시 서버 1대** (Lightsail $5~7/월) 에서 WebSocket Room 서버 | 아래 §4 |

Amplify Hosting 은 "Git 연결만으로 배포"가 장점이므로 초기 데모(트래픽 미미)에는 써도 됩니다. 이미지 트래픽이 늘면 CloudFront 로 옮깁니다.

## 4. 실시간 통신: 메시지당 과금은 위치 동기화에 비싸다

API Gateway WebSocket 은 받은 메시지와 보낸 메시지를 모두 셉니다. 한 사용자가 초당 5회 위치를 보내고 같은 Room 에 평균 5명이 있으면, 사용자 1명이 1분에 만드는 메시지는 수신 300 + 중계 300×4 = 1,500건입니다.

| 방식 | 10분 방문 1회당 메시지 | 방문 5천/월 | 6만/월 | 70만/월 |
| --- | --- | --- | --- | --- |
| 5Hz, 항상 전송 | 15,000 | 약 $75 | 약 $900 | 약 $10,500 |
| 2Hz, 움직일 때만(40%) | 2,400 | 약 $12 | 약 $145 | 약 $1,700 |
| Lightsail 상시 서버 | — | $5~7 | $5~7 | $7~20 (상위 플랜) |

(us-east-1 $1.00/100만 건 기준. 서울은 14% 더 비쌉니다. 메시지마다 Lambda 호출 비용이 추가됩니다. IoT Core 와 AppSync Events 도 메시지당 약 $1/100만 건이라 결론이 같습니다.)

Room 당 20~30명 규모의 위치 중계는 작은 Node.js 프로세스 하나로 충분하므로 상시 서버가 압도적으로 쌉니다. 단점은 서버리스가 아니라는 점(패치·재시작 관리, 단일 장애점)입니다. 프로토콜을 `RoomTransport` 인터페이스 뒤에 두어 나중에 바꿀 수 있게 합니다.

## 5. 월 예상 비용

가정: 방문 1회 = 10분, 전송 7MB(앱 1MB + 전시관 3곳 × 이미지 2MB), API 15회, DynamoDB 읽기 12·쓰기 1. 가입자의 20% 가 전시관을 만들고 3MB 를 저장. 12개월 한정 무료는 제외, 상시 무료는 반영. us-east-1 단가.

| 항목 | 소규모 (MAU 1천, 방문 5천) | 중간 (MAU 1만, 방문 6만) | 대규모 (MAU 10만, 방문 70만) |
| --- | --- | --- | --- |
| 전송량 | 35GB | 420GB | 4.9TB |
| CloudFront 전송 | $0 (1TB 이내) | $0 (1TB 이내) | 약 $330 (한국 권역 단가면 약 $470) |
| CloudFront 요청 | $0 | $0 | 약 $18 |
| S3 저장·요청 | $0.1 미만 | 약 $0.2 | 약 $2 |
| API Gateway HTTP | 약 $0.1 | 약 $0.9 | 약 $10.5 |
| Lambda | $0 (무료 범위) | $0 (무료 범위) | 약 $2~6 |
| DynamoDB | $0.1 미만 | 약 $0.2 | 약 $1.5 |
| 실시간 (Lightsail) | $5 | $5~7 | $7~20 |
| 인증 (Cognito Lite) | $0 | $0 | 약 $495 (직접 구현 시 $0 에 가까움) |
| **합계** | **약 $5~6** | **약 $7~9** | **약 $870~1,020** (인증 직접 구현 시 약 $370~530) |

도메인·Route 53($0.50/호스팅 영역), CloudWatch 로그, 세금은 포함하지 않았습니다. 소·중규모에서는 실시간 서버가 비용의 대부분이고, 대규모에서는 이미지 전송과 인증이 좌우합니다. 이미지 최적화(WebP, 긴 변 1600px 이하, 긴 캐시)가 가장 큰 절감 수단입니다.

## 6. 확인하지 못한 것

- 2025-07-15 이후 계정에 12개월 한정 혜택(API Gateway, Amplify, S3 5GB, IoT, AppSync)이 적용되는지. 가격 페이지는 여전히 "신규 고객" 대상으로 적고 있으나 프리 티어 문서는 상시 무료와 단기 체험만 언급합니다.
- 프리 티어 FAQ 가 크레딧 만료를 6개월과 12개월로 다르게 적고 있고 "2026년 10월 새 가입 경험"을 언급하는데, 무엇이 바뀌었는지 확인하지 못했습니다.
- Cognito 서울 리전 단가, Lightsail 무료 체험의 현재 적용 여부.
- Lambda·DynamoDB·CloudFront·Cognito 의 "상시 무료" 표기는 AWS 프리 티어 카탈로그 항목 기준입니다.

## 7. 출처

- 프리 티어: https://aws.amazon.com/blogs/aws/aws-free-tier-update-new-customers-can-get-started-and-explore-aws-with-up-to-200-in-credits/ · https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html · https://aws.amazon.com/free/free-tier-faqs/
- https://aws.amazon.com/amplify/pricing/ · https://aws.amazon.com/lambda/pricing/ · https://aws.amazon.com/api-gateway/pricing/
- https://aws.amazon.com/dynamodb/pricing/on-demand/ · https://aws.amazon.com/blogs/database/new-amazon-dynamodb-lowers-pricing-for-on-demand-throughput-and-global-tables/
- https://aws.amazon.com/s3/pricing/ · https://aws.amazon.com/cloudfront/pricing/ · https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html
- https://aws.amazon.com/iot-core/pricing/ · https://aws.amazon.com/appsync/pricing/ · https://aws.amazon.com/lightsail/pricing/ · https://aws.amazon.com/ec2/pricing/on-demand/ · https://aws.amazon.com/cognito/pricing/
