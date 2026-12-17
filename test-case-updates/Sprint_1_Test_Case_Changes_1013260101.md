# Sprint 1 Test Case Corrections

- Source file: Sprint 1 Test Case.xlsx, sheet `Test Case`
- Date: 2026-10-13
- Prepared by: Virgelio Santos
- Test cases changed: 89
- Fields changed: 163
- Match key: `Test Case ID` (column A). Row and cell refer to the corrected file; no rows were added, removed or moved.
- Fields not listed for a test case are unchanged.

## Reason codes

| Code | Source | Reason |
| --- | --- | --- |
| R01 | STS-25 | Default landing page after SSO login is the Transaction page. |
| R02 | STS-53 | An approver role cannot be added to a user whose first role is User; use a T1-first account. |
| R03 | STS-53 | T1 Approver + T2 Approver is not an allowed role combination. |
| R04 | STS-23, STS-24 | Stock Type and Certificate Numbering are Stock Transfer Configuration (Admin), not maintenance modules. |
| R05 | STS-24 | Use the STS-24 column names: ID (205 to 2647), Stock Code (name), Stock Type (short value). |
| R06 | STS-21, STS-23 | Certificate numbering starts at 1 by default; a configured starting point overrides it. |
| R07 | STS-22 | User roles are managed in STS User Management, not PingOne groups. |
| R08 | STS-22, STS-53 | Admin cannot change maintenance modules; Company, Stockholder and Company Share cases run as User (TDR-USR-002). |
| R09 | STS-19 | Stockholder Code is mandatory free text, pre-filled from the sequence and editable; an edit is an override needing Team Leader approval. |
| R10 | STS-19 | Stockholder Type values: Individual, Organization (exact labels to confirm). |
| R11 | STS-22, STS-53 | Open question resolved: Admin restriction on maintenance modules is confirmed. |
| R12 | Test Data | Test data now references the matching TDR account. |
| R13 | STS-53 | Role name is User, not Standard User. |
| R14 | Login flow | No "Log in with SSO" button: opening the system URL redirects to PingOne; an active session or token skips the PingOne sign-in. |

## Index

| Test Case ID | Row | Fields changed | Reason codes |
| --- | --- | --- | --- |
| TC-113 | 14 | Pre-conditions, Test Data, Test Steps, Notes/Comments | R02 |
| TC-115 | 16 | Pre-conditions, Test Data, Notes/Comments | R02 |
| TC-117 | 18 | Test Case name, Description, Pre-conditions, Test Data, Test Steps, Expected Result, Notes/Comments | R03 |
| TC-123 | 24 | Notes/Comments | R11 |
| TC-126 | 27 | Notes/Comments | R11 |
| TC-153 | 54 | Notes/Comments | R06 |
| TC-164 | 65 | Test Data | R05 |
| TC-166 | 67 | Pre-conditions, Test Data, Test Steps, Notes/Comments | R05 |
| TC-167 | 68 | Test Case name, Description, Pre-conditions, Test Data, Test Steps | R05 |
| TC-177 | 78 | Description, Test Steps | R05 |
| TC-178 | 79 | Test Case name, Description, Pre-conditions, Test Data, Test Steps | R05 |
| TC-179 | 80 | Test Data | R08 |
| TC-182 | 83 | Expected Result, Notes/Comments | R01 |
| TC-183 | 84 | Expected Result, Notes/Comments | R01 |
| TC-185 | 86 | Test Data | R12 |
| TC-186 | 87 | Expected Result | R01 |
| TC-187 | 88 | Description, Pre-conditions, Test Data, Notes/Comments | R07, R12 |
| TC-188 | 89 | Pre-conditions | R07 |
| TC-189 | 90 | Pre-conditions, Test Steps, Expected Result | R13 |
| TC-190 | 91 | Description, Pre-conditions, Notes/Comments | R07 |
| TC-191 | 92 | Description, Pre-conditions, Notes/Comments | R07 |
| TC-192 | 93 | Test Case name, Description, Pre-conditions, Test Steps, Notes/Comments | R07 |
| TC-205 | 106 | Pre-conditions, Test Data | R08 |
| TC-206 | 107 | Pre-conditions, Test Data | R08 |
| TC-207 | 108 | Test Data | R08 |
| TC-208 | 109 | Pre-conditions, Test Data | R08 |
| TC-209 | 110 | Pre-conditions, Test Data | R08 |
| TC-210 | 111 | Test Data | R08 |
| TC-211 | 112 | Pre-conditions, Test Data | R08 |
| TC-213 | 114 | Test Data | R08 |
| TC-214 | 115 | Test Data | R08 |
| TC-215 | 116 | Test Data | R08 |
| TC-216 | 117 | Test Data | R08 |
| TC-217 | 118 | Test Data | R08 |
| TC-218 | 119 | Test Data | R08 |
| TC-219 | 120 | Pre-conditions, Test Data | R08 |
| TC-220 | 121 | Test Data | R08 |
| TC-221 | 122 | Test Data | R08 |
| TC-222 | 123 | Test Data | R08 |
| TC-223 | 124 | Test Data | R08 |
| TC-224 | 125 | Test Data | R08 |
| TC-225 | 126 | Test Data | R08 |
| TC-226 | 127 | Test Data | R08 |
| TC-227 | 128 | Pre-conditions, Test Data, Notes/Comments | R08, R09 |
| TC-228 | 129 | Test Data, Expected Result, Notes/Comments | R08, R09 |
| TC-229 | 130 | Test Data | R08 |
| TC-230 | 131 | Pre-conditions, Test Data | R08 |
| TC-231 | 132 | Description, Pre-conditions, Test Data, Notes/Comments | R08, R09 |
| TC-232 | 133 | Pre-conditions, Test Data | R08 |
| TC-233 | 134 | Test Data | R08 |
| TC-234 | 135 | Pre-conditions, Test Data, Expected Result, Notes/Comments | R08, R10 |
| TC-235 | 136 | Pre-conditions, Test Data | R08 |
| TC-236 | 137 | Pre-conditions, Test Data | R08 |
| TC-237 | 138 | Pre-conditions, Test Data | R08 |
| TC-238 | 139 | Pre-conditions, Test Data | R08 |
| TC-239 | 140 | Pre-conditions, Test Data | R08 |
| TC-240 | 141 | Pre-conditions, Test Data | R08 |
| TC-241 | 142 | Pre-conditions, Test Data, Notes/Comments | R08, R09 |
| TC-242 | 143 | Test Data | R08 |
| TC-243 | 144 | Test Data | R08 |
| TC-244 | 145 | Test Data | R08 |
| TC-245 | 146 | Test Data | R08 |
| TC-246 | 147 | Test Data | R08 |
| TC-247 | 148 | Test Data | R08 |
| TC-248 | 149 | Test Data | R08 |
| TC-249 | 150 | Test Data | R08 |
| TC-250 | 151 | Test Data | R08 |
| TC-251 | 152 | Test Data | R08 |
| TC-252 | 153 | Pre-conditions, Test Data | R08 |
| TC-253 | 154 | Test Data | R08 |
| TC-254 | 155 | Pre-conditions, Test Data | R08 |
| TC-255 | 156 | Test Data | R08 |
| TC-256 | 157 | Pre-conditions, Test Data | R08 |
| TC-257 | 158 | Pre-conditions, Test Data | R08 |
| TC-258 | 159 | Test Data | R08 |
| TC-259 | 160 | Test Data | R08 |
| TC-260 | 161 | Test Data | R08 |
| TC-261 | 162 | Test Data | R08 |
| TC-262 | 163 | Test Data | R08 |
| TC-263 | 164 | Test Data | R08 |
| TC-264 | 165 | Pre-conditions, Test Data, Expected Result, Notes/Comments | R06, R08 |
| TC-265 | 166 | Test Data | R08 |
| TC-266 | 167 | Test Data | R08 |
| TC-267 | 168 | Test Data | R08 |
| TC-268 | 169 | Test Data | R08 |
| TC-269 | 170 | Test Data | R08 |
| TC-270 | 171 | Test Data | R08 |
| TC-278 | 179 | Description, Test Data, Notes/Comments | R04 |
| TC-292 | 193 | Pre-conditions, Test Data | R08 |

## Changes

### TC-113

- Test case name: Verify assigning multiple roles to a user
- Row: 14
- Reason codes: R02

#### Pre-conditions

- Cell: F14

Before:

```text
Admin is logged in; user account exists
```

After:

```text
Admin is logged in; target user's first role is T1 Approver
```

#### Test Data

- Cell: H14

Before:

```text
Login: Admin account
User: existing.user@company.com
Roles: User + T1 Approver
```

After:

```text
Login: Admin account
User: TDR-USR-008 rbac.t1.first@company.com (first role T1 Approver)
Role to add: User
```

#### Test Steps

- Cell: I14

Before:

```text
1. Go to User Management
2. Open the user
3. Assign the User and T1 Approver roles
4. Click Save
5. Log in as the user
```

After:

```text
1. Go to User Management
2. Open the user
3. Add the User role (T1 Approver is already assigned)
4. Click Save
5. Log in as the user
```

#### Notes/Comments

- Cell: R14

Before:

```text
Scenario: TS-103
```

After:

```text
Scenario: TS-103
Updated: uses a T1-first account. Adding an approver role to a User-first account is blocked per STS-53 (see TC-283).
```

### TC-115

- Test case name: Verify removing a role from a user with multiple roles
- Row: 16
- Reason codes: R02

#### Pre-conditions

- Cell: F16

Before:

```text
Admin is logged in; user has User + T1 Approver roles
```

After:

```text
Admin is logged in; user's first role is T1 Approver and the User role was added (state after TC-113)
```

#### Test Data

- Cell: H16

Before:

```text
Login: Admin account
User: existing.user@company.com
```

After:

```text
Login: Admin account
User: TDR-USR-008 rbac.t1.first@company.com
```

#### Notes/Comments

- Cell: R16

Before:

```text
Scenario: TS-103
```

After:

```text
Scenario: TS-103
Updated: uses the T1-first account from TC-113.
```

### TC-117

- Test case name: Verify T1 Approver and T2 Approver roles cannot be combined on one user
- Row: 18
- Reason codes: R03

#### Test Case name

- Cell: D18

Before:

```text
Verify a user with T1 and T2 roles cannot approve the same transaction at both levels
```

After:

```text
Verify T1 Approver and T2 Approver roles cannot be combined on one user
```

#### Description

- Cell: E18

Before:

```text
Validate segregation of duties when one user holds both approver roles.
```

After:

```text
Validate that a user cannot hold both approver roles; STS-53 allows T1 or T2 only together with User and/or Admin.
```

#### Pre-conditions

- Cell: F18

Before:

```text
User has both T1 Approver and T2 Approver roles; transaction pending T1 approval
```

After:

```text
Admin is logged in; target user has the T1 Approver role
```

#### Test Data

- Cell: H18

Before:

```text
User: approver.both@company.com
```

After:

```text
Login: TDR-USR-001 (Admin)
Target: TDR-USR-006 approver.both@company.com (T1 Approver)
```

#### Test Steps

- Cell: I18

Before:

```text
1. Log in as the user
2. Approve the transaction at T1 level
3. Try to approve the same transaction at T2 level
```

After:

```text
1. Go to User Management
2. Open the target user
3. Add the T2 Approver role
4. Click Save
```

#### Expected Result

- Cell: J18

Before:

```text
System prevents the same user from approving at both levels (or behaves as per business rule).
```

After:

```text
Assignment is blocked with a clear message; the user keeps the T1 Approver role only.
```

#### Notes/Comments

- Cell: R18

Before:

```text
Scenario: TS-103
```

After:

```text
Scenario: TS-103
Updated: T1 + T2 is not an allowed combination in the STS-53 access matrix. Also traces to SL-005.
```

### TC-123

- Test case name: Verify Admin can manage master data
- Row: 24
- Reason codes: R11

#### Notes/Comments

- Cell: R24

Before:

```text
Scenario: TS-105
Also traces to SL-005 (STS-53) access matrix.
OPEN QUESTION: STS-22/STS-53 allow Admin to 'Manage master data' but restrict 'Making changes to maintenance modules'. Confirm with BA which screens each covers.
```

After:

```text
Scenario: TS-105
Also traces to SL-005 (STS-53) access matrix.
```

### TC-126

- Test case name: Verify Admin cannot make changes to maintenance modules
- Row: 27
- Reason codes: R11

#### Notes/Comments

- Cell: R27

Before:

```text
Scenario: TS-105
Also traces to SL-005 (STS-53) access matrix.
OPEN QUESTION: STS-22/STS-53 allow Admin to 'Manage master data' but restrict 'Making changes to maintenance modules'. Confirm with BA which screens each covers.
```

After:

```text
Scenario: TS-105
Also traces to SL-005 (STS-53) access matrix.
```

### TC-153

- Test case name: Verify first issuance uses the configured starting number
- Row: 54
- Reason codes: R06

#### Notes/Comments

- Cell: R54

Before:

```text
Scenario: TS-112
```

After:

```text
Scenario: TS-112
1001 is a sample configured value. With no starting point configured, numbering starts at 1 (STS-21, TC-264).
```

### TC-164

- Test case name: Verify Admin can add a new stock type
- Row: 65
- Reason codes: R05

#### Test Data

- Cell: H65

Before:

```text
Login: Admin account
Stock code: 300
Stock type: Test Common
Code: TC
Par value: 1.00
```

After:

```text
Login: Admin account
Stock Code: Test Common
Stock Type: TC
Par value: 1.00
```

### TC-166

- Test case name: Verify adding a stock type with a duplicate stock code
- Row: 67
- Reason codes: R05

#### Pre-conditions

- Cell: F67

Before:

```text
Admin is logged in; stock code 205 already exists
```

After:

```text
Admin is logged in; Stock Code 'Common' already exists (ID 205)
```

#### Test Data

- Cell: H67

Before:

```text
Login: Admin account
Stock code: 205
```

After:

```text
Login: Admin account
Stock Code: Common
```

#### Test Steps

- Cell: I67

Before:

```text
1. Click Add
2. Enter stock code 205 with other valid details
3. Click Save
```

After:

```text
1. Click Add
2. Enter Stock Code 'Common' with other valid details
3. Click Save
```

#### Notes/Comments

- Cell: R67

Before:

```text
Scenario: TS-115
```

After:

```text
Scenario: TS-115
The current list already repeats some Stock Codes (e.g., R. Preferred, Preferred A); confirm the uniqueness rule.
```

### TC-167

- Test case name: Verify adding a stock type with a duplicate Stock Type value
- Row: 68
- Reason codes: R05

#### Test Case name

- Cell: D68

Before:

```text
Verify adding a stock type with a duplicate short code
```

After:

```text
Verify adding a stock type with a duplicate Stock Type value
```

#### Description

- Cell: E68

Before:

```text
Validate handling of duplicate short codes (e.g., RP, PA, PB already used more than once in the current list).
```

After:

```text
Validate handling of duplicate Stock Type values (e.g., RP, PA, PB already used more than once in the current list).
```

#### Pre-conditions

- Cell: F68

Before:

```text
Admin is logged in; code RP already exists
```

After:

```text
Admin is logged in; Stock Type RP already exists
```

#### Test Data

- Cell: H68

Before:

```text
Login: Admin account
Code: RP
```

After:

```text
Login: Admin account
Stock Type: RP
```

#### Test Steps

- Cell: I68

Before:

```text
1. Click Add
2. Enter a new stock type using code RP
3. Click Save
```

After:

```text
1. Click Add
2. Enter a new stock type using Stock Type RP
3. Click Save
```

### TC-177

- Test case name: Verify the existing stock type list is loaded correctly
- Row: 78
- Reason codes: R05

#### Description

- Cell: E78

Before:

```text
Validate that the 26 current stock types (IDs 1 to 26, stock codes 205 to 2647) are present and correct.
```

After:

```text
Validate that the 26 current stock types (IDs 205 to 2647) are present and correct.
```

#### Test Steps

- Cell: I78

Before:

```text
1. Open Stock Type Configuration
2. Compare each record (ID, stock code, stock type, code) with the reference list
```

After:

```text
1. Open Stock Type Configuration
2. Compare each record (ID, Stock Code, Stock Type) with the reference list
```

### TC-178

- Test case name: Verify a record with no Stock Type value is displayed correctly
- Row: 79
- Reason codes: R05

#### Test Case name

- Cell: D79

Before:

```text
Verify a stock type with no short code is displayed correctly
```

After:

```text
Verify a record with no Stock Type value is displayed correctly
```

#### Description

- Cell: E79

Before:

```text
Validate display of stock code 2647 (Redeemable Convertible), whose code is NULL.
```

After:

```text
Validate display of ID 2647 (Stock Code: Redeemable Convertible), whose Stock Type is NULL.
```

#### Pre-conditions

- Cell: F79

Before:

```text
Stock type 2647 exists
```

After:

```text
ID 2647 exists
```

#### Test Data

- Cell: H79

Before:

```text
Stock code: 2647
```

After:

```text
ID: 2647
```

#### Test Steps

- Cell: I79

Before:

```text
1. Open Stock Type Configuration
2. Find stock code 2647
3. Check it in a dropdown in another module
```

After:

```text
1. Open Stock Type Configuration
2. Find ID 2647
3. Check it in a dropdown in another module
```

### TC-179

- Test case name: Verify the stock type list is used in Master Data modules
- Row: 80
- Reason codes: R08

#### Test Data

- Cell: H80

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-182

- Test case name: Verify successful login via PingOne SSO (OIDC)
- Row: 83
- Reason codes: R01

#### Expected Result

- Cell: J83

Before:

```text
User is redirected back to the system, logged in, and lands on the dashboard/home page.
```

After:

```text
User is redirected back to the system, logged in, and lands on the Transaction page (default page).
```

#### Notes/Comments

- Cell: R83

Before:

```text
Scenario: TS-119
```

After:

```text
Scenario: TS-119
Updated: default landing page is the Transaction page per STS-25.
```

### TC-183

- Test case name: Verify successful login via PingOne SSO (SAML)
- Row: 84
- Reason codes: R01

#### Expected Result

- Cell: J84

Before:

```text
SAML assertion is accepted; user is logged in and lands on the dashboard/home page.
```

After:

```text
SAML assertion is accepted; user is logged in and lands on the Transaction page (default page).
```

#### Notes/Comments

- Cell: R84

Before:

```text
Scenario: TS-119
```

After:

```text
Scenario: TS-119
Updated: default landing page is the Transaction page per STS-25.
```

### TC-185

- Test case name: Verify login with MFA enabled
- Row: 86
- Reason codes: R12

#### Test Data

- Cell: H86

Before:

```text
Username: sso.standard@company.com
Password: <valid PingOne password>
MFA: registered device/app
```

After:

```text
Username: TDR-USR-013 (MFA-enabled account)
Password: <valid PingOne password>
MFA: registered device/app
```

### TC-186

- Test case name: Verify redirect to originally requested page after login
- Row: 87
- Reason codes: R01

#### Expected Result

- Cell: J87

Before:

```text
User is redirected to the originally requested page, not only the default home page.
```

After:

```text
User is redirected to the originally requested page, not the default Transactions page (the main page; there is no dashboard).
```

### TC-187

- Test case name: Verify Admin role is mapped correctly after SSO login
- Row: 88
- Reason codes: R07, R12

#### Description

- Cell: E88

Before:

```text
Validate that a user in the Admin group receives Admin permissions.
```

After:

```text
Validate that a user with the Admin role in STS receives Admin permissions after SSO login.
```

#### Pre-conditions

- Cell: F88

Before:

```text
User belongs to the Admin group in PingOne
```

After:

```text
User is assigned the Admin role in STS User Management
```

#### Test Data

- Cell: H88

Before:

```text
Username: sso.admin@company.com
Password: <valid PingOne password>
```

After:

```text
Username: TDR-USR-001 sso.admin@company.com
Password: <valid PingOne password>
```

#### Notes/Comments

- Cell: R88

Before:

```text
Scenario: TS-120
```

After:

```text
Scenario: TS-120
Updated: roles are managed in STS User Management, not PingOne groups.
```

### TC-188

- Test case name: Verify User role is mapped correctly after SSO login
- Row: 89
- Reason codes: R07

#### Pre-conditions

- Cell: F89

Before:

```text
User is mapped to the User role only
```

After:

```text
User is assigned the User role only in STS User Management
```

### TC-189

- Test case name: Verify restricted page is blocked via direct URL
- Row: 90
- Reason codes: R13

#### Pre-conditions

- Cell: F90

Before:

```text
User is logged in with the Standard User role
```

After:

```text
User is logged in with the User role
```

#### Test Steps

- Cell: I90

Before:

```text
1. Log in via SSO as a standard user
2. Enter an admin-only URL in the browser address bar
```

After:

```text
1. Log in via SSO as a User-role user
2. Enter an admin-only URL in the browser address bar
```

#### Expected Result

- Cell: J90

Before:

```text
Access is denied (403 / Access Denied page) and no restricted data is displayed.
```

After:

```text
No restricted data is displayed. Any outcome (Access Denied, blank page, redirect) is acceptable as long as no data is shown.
```

### TC-190

- Test case name: Verify permissions for a user with multiple roles
- Row: 91
- Reason codes: R07

#### Description

- Cell: E91

Before:

```text
Validate that a user in multiple mapped groups receives permissions according to the configured rule.
```

After:

```text
Validate that a user with two or more roles assigned in STS receives the combined permissions after SSO login.
```

#### Pre-conditions

- Cell: F91

Before:

```text
User belongs to two or more mapped groups in PingOne
```

After:

```text
User has two or more roles assigned in STS User Management
```

#### Notes/Comments

- Cell: R91

Before:

```text
Scenario: TS-120
```

After:

```text
Scenario: TS-120
Updated: roles are managed in STS User Management, not PingOne groups.
```

### TC-191

- Test case name: Verify login for a user with no role assigned
- Row: 92
- Reason codes: R07

#### Description

- Cell: E92

Before:

```text
Validate system behavior when an authenticated user has no mapped role.
```

After:

```text
Validate system behavior when an authenticated user has no role assigned in STS.
```

#### Pre-conditions

- Cell: F92

Before:

```text
User is active in PingOne and assigned to the app but has no mapped group
```

After:

```text
User is active in PingOne and assigned to the STS app but has no role in STS User Management
```

#### Notes/Comments

- Cell: R92

Before:

```text
Scenario: TS-120
```

After:

```text
Scenario: TS-120
Updated: roles are managed in STS User Management, not PingOne groups.
```

### TC-192

- Test case name: Verify role change in STS User Management is reflected on next login
- Row: 93
- Reason codes: R07

#### Test Case name

- Cell: D93

Before:

```text
Verify role change in PingOne is reflected on next login
```

After:

```text
Verify role change in STS User Management is reflected on next login
```

#### Description

- Cell: E93

Before:

```text
Validate that updated group membership in PingOne applies on the user's next login.
```

After:

```text
Validate that a role change made in STS User Management applies on the user's next login.
```

#### Pre-conditions

- Cell: F93

Before:

```text
User is logged in with the Standard User role; admin access to PingOne available
```

After:

```text
User is logged in with the User role; Admin account (TDR-USR-001) available
```

#### Test Steps

- Cell: I93

Before:

```text
1. Log out of the system
2. In PingOne, move the user to the Admin group
3. Log in again via SSO
4. Review the visible menus and features
```

After:

```text
1. Log out of the system
2. As Admin, change the user's role to Admin in STS User Management
3. Log in again as the user via SSO
4. Review the visible menus and features
```

#### Notes/Comments

- Cell: R93

Before:

```text
Scenario: TS-120
```

After:

```text
Scenario: TS-120
Updated: roles are managed in STS User Management, not PingOne groups.
```

### TC-205

- Test case name: Verify creating a company profile with all required details
- Row: 106
- Reason codes: R08

#### Pre-conditions

- Cell: F106

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H106

Before:

```text
Login: Authorized User account
Name, Business name, SEC Reg No., TIN, Incorporation date, Officers, Addresses: valid test data
```

After:

```text
Login: TDR-USR-002 (User role)
Name, Business name, SEC Reg No., TIN, Incorporation date, Officers, Addresses: valid test data
```

### TC-206

- Test case name: Verify Company Code is auto-assigned from its own sequence
- Row: 107
- Reason codes: R08

#### Pre-conditions

- Cell: F107

Before:

```text
Authorized User is logged in; note the last Company Code issued
```

After:

```text
User-role account (TDR-USR-002) is logged in; note the last Company Code issued
```

#### Test Data

- Cell: H107

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-207

- Test case name: Verify Company Code sequence is independent from the Stockholder Code sequence
- Row: 108
- Reason codes: R08

#### Test Data

- Cell: H108

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-208

- Test case name: Verify mandatory fields on company creation
- Row: 109
- Reason codes: R08

#### Pre-conditions

- Cell: F109

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H109

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-209

- Test case name: Verify field validations (TIN, SEC Reg No., incorporation date)
- Row: 110
- Reason codes: R08

#### Pre-conditions

- Cell: F110

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H110

Before:

```text
Login: Authorized User account
TIN: invalid format
SEC Reg No.: invalid format
Incorporation date: future date
```

After:

```text
Login: TDR-USR-002 (User role)
TIN: invalid format
SEC Reg No.: invalid format
Incorporation date: future date
```

### TC-210

- Test case name: Verify duplicate company (same SEC Reg No. or TIN) is rejected
- Row: 111
- Reason codes: R08

#### Test Data

- Cell: H111

Before:

```text
Login: Authorized User account
SEC Reg No./TIN: same as existing company
```

After:

```text
Login: TDR-USR-002 (User role)
SEC Reg No./TIN: same as existing company
```

### TC-211

- Test case name: Verify multiple officers and addresses can be added
- Row: 112
- Reason codes: R08

#### Pre-conditions

- Cell: F112

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H112

Before:

```text
Login: Authorized User account
Officers: 3 entries
Addresses: 2 entries
```

After:

```text
Login: TDR-USR-002 (User role)
Officers: 3 entries
Addresses: 2 entries
```

### TC-213

- Test case name: Verify searching company profiles
- Row: 114
- Reason codes: R08

#### Test Data

- Cell: H114

Before:

```text
Login: Authorized User account
Search: existing code / partial name / non-existing value
```

After:

```text
Login: TDR-USR-002 (User role)
Search: existing code / partial name / non-existing value
```

### TC-214

- Test case name: Verify viewing a company profile
- Row: 115
- Reason codes: R08

#### Test Data

- Cell: H115

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-215

- Test case name: Verify updating a non-core field
- Row: 116
- Reason codes: R08

#### Test Data

- Cell: H116

Before:

```text
Login: Authorized User account
Field: Officers (add/change an officer)
```

After:

```text
Login: TDR-USR-002 (User role)
Field: Officers (add/change an officer)
```

### TC-216

- Test case name: Verify updating the Company Name requires an SEC-approved amendment
- Row: 117
- Reason codes: R08

#### Test Data

- Cell: H117

Before:

```text
Login: Authorized User account
New name: <test name>
```

After:

```text
Login: TDR-USR-002 (User role)
New name: <test name>
```

### TC-217

- Test case name: Verify updating the Company Address requires an SEC-approved amendment
- Row: 118
- Reason codes: R08

#### Test Data

- Cell: H118

Before:

```text
Login: Authorized User account
New address: <test address>
```

After:

```text
Login: TDR-USR-002 (User role)
New address: <test address>
```

### TC-218

- Test case name: Verify core field change is applied after an SEC-approved amendment
- Row: 119
- Reason codes: R08

#### Test Data

- Cell: H119

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-219

- Test case name: Verify manual override of Company Code is sent for Team Leader approval
- Row: 120
- Reason codes: R08

#### Pre-conditions

- Cell: F120

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H120

Before:

```text
Login: Authorized User account
Override code: <unused code>
```

After:

```text
Login: TDR-USR-002 (User role)
Override code: <unused code>
```

### TC-220

- Test case name: Verify Team Leader can approve a Company Code override
- Row: 121
- Reason codes: R08

#### Test Data

- Cell: H121

Before:

```text
Login: Team Leader (T1 Approver) account
```

After:

```text
Login: TDR-USR-003 (Team Leader / T1 Approver)
```

### TC-221

- Test case name: Verify Team Leader can reject a Company Code override
- Row: 122
- Reason codes: R08

#### Test Data

- Cell: H122

Before:

```text
Login: Team Leader (T1 Approver) account
```

After:

```text
Login: TDR-USR-003 (Team Leader / T1 Approver)
```

### TC-222

- Test case name: Verify override with a Company Code that already exists is rejected
- Row: 123
- Reason codes: R08

#### Test Data

- Cell: H123

Before:

```text
Login: Authorized User account
Override code: <existing code>
```

After:

```text
Login: TDR-USR-002 (User role)
Override code: <existing code>
```

### TC-223

- Test case name: Verify users without Team Leader role cannot approve overrides
- Row: 124
- Reason codes: R08

#### Test Data

- Cell: H124

Before:

```text
Login: Authorized User / Viewer account
```

After:

```text
Login: TDR-USR-002 (User) / TDR-USR-005 (Viewer)
```

### TC-224

- Test case name: Verify deactivating a company profile
- Row: 125
- Reason codes: R08

#### Test Data

- Cell: H125

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-225

- Test case name: Verify an inactive company cannot be used in new transactions
- Row: 126
- Reason codes: R08

#### Test Data

- Cell: H126

Before:

```text
Login: User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-226

- Test case name: Verify deleting a company profile
- Row: 127
- Reason codes: R08

#### Test Data

- Cell: H127

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-227

- Test case name: Verify creating a stockholder with all mandatory fields
- Row: 128
- Reason codes: R08, R09

#### Pre-conditions

- Cell: F128

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H128

Before:

```text
Login: Authorized User account
Name, Stockholder type, Group ID, Address, Country, Nationality: valid test data
```

After:

```text
Login: TDR-USR-002 (User role)
Stockholder Code (pre-filled, editable), Name, Stockholder type, Group ID, Address, Country, Nationality: valid test data
```

#### Notes/Comments

- Cell: R128

Before:

```text
Scenario: TS-129
```

After:

```text
Scenario: TS-129
Decision 2026-10-13: Stockholder Code is mandatory free text, pre-filled from the stockholder sequence and editable; an edit is an override that needs Team Leader approval (STS-19).
```

### TC-228

- Test case name: Verify Stockholder Code is auto-assigned from its own sequence
- Row: 129
- Reason codes: R08, R09

#### Test Data

- Cell: H129

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

#### Expected Result

- Cell: J129

Before:

```text
Codes are assigned automatically and consecutively from the stockholder sequence.
```

After:

```text
Stockholder Code is pre-filled automatically and consecutively from the stockholder sequence and stays editable (free text).
```

#### Notes/Comments

- Cell: R129

Before:

```text
Scenario: TS-129
```

After:

```text
Scenario: TS-129
Decision 2026-10-13: Stockholder Code is mandatory free text, pre-filled from the stockholder sequence and editable; an edit is an override that needs Team Leader approval (STS-19).
```

### TC-229

- Test case name: Verify Stockholder Code sequence is independent from the Company Code sequence
- Row: 130
- Reason codes: R08

#### Test Data

- Cell: H130

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-230

- Test case name: Verify Save is disabled until all mandatory fields are filled
- Row: 131
- Reason codes: R08

#### Pre-conditions

- Cell: F131

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H131

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-231

- Test case name: Verify Save stays disabled when any single mandatory field is blank
- Row: 132
- Reason codes: R08, R09

#### Description

- Cell: E132

Before:

```text
Validate each mandatory field: Name, Stockholder type, Group ID, Address, Country, Nationality.
```

After:

```text
Validate each mandatory field: Stockholder Code, Name, Stockholder type, Group ID, Address, Country, Nationality.
```

#### Pre-conditions

- Cell: F132

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H132

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

#### Notes/Comments

- Cell: R132

Before:

```text
Scenario: TS-129
```

After:

```text
Scenario: TS-129
Decision 2026-10-13: Stockholder Code is mandatory free text, pre-filled from the stockholder sequence and editable; an edit is an override that needs Team Leader approval (STS-19).
```

### TC-232

- Test case name: Verify TIN requirement on stockholder creation
- Row: 133
- Reason codes: R08

#### Pre-conditions

- Cell: F133

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H133

Before:

```text
Login: Authorized User account
TIN: blank / valid
```

After:

```text
Login: TDR-USR-002 (User role)
TIN: blank / valid
```

### TC-233

- Test case name: Verify duplicate stockholder (same TIN) handling
- Row: 134
- Reason codes: R08

#### Test Data

- Cell: H134

Before:

```text
Login: Authorized User account
TIN: same as existing stockholder
```

After:

```text
Login: TDR-USR-002 (User role)
TIN: same as existing stockholder
```

### TC-234

- Test case name: Verify Stockholder Type dropdown
- Row: 135
- Reason codes: R08, R10

#### Pre-conditions

- Cell: F135

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H135

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

#### Expected Result

- Cell: J135

Before:

```text
Dropdown shows the agreed selections; free text cannot be entered.
```

After:

```text
Dropdown shows Individual and Organization; free text cannot be entered.
```

#### Notes/Comments

- Cell: R135

Before:

```text
Scenario: TS-130
```

After:

```text
Scenario: TS-130
Selections per 2026-10-13 discussion; exact labels to confirm (STS-19 lists none).
```

### TC-235

- Test case name: Verify Country dropdown
- Row: 136
- Reason codes: R08

#### Pre-conditions

- Cell: F136

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H136

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-236

- Test case name: Verify Nationality dropdown and Resident Alien tick box
- Row: 137
- Reason codes: R08

#### Pre-conditions

- Cell: F137

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H137

Before:

```text
Login: Authorized User account
Nationality: foreign nationality
Resident Alien: ticked
```

After:

```text
Login: TDR-USR-002 (User role)
Nationality: foreign nationality
Resident Alien: ticked
```

### TC-237

- Test case name: Verify ID upload accepts JPEG and PDF files
- Row: 138
- Reason codes: R08

#### Pre-conditions

- Cell: F138

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H138

Before:

```text
Login: Authorized User account
Files: TDR-SH-004 (sample_id.jpg, sample_id.jpeg, sample_id.pdf)
```

After:

```text
Login: TDR-USR-002 (User role)
Files: TDR-SH-004 (sample_id.jpg, sample_id.jpeg, sample_id.pdf)
```

### TC-238

- Test case name: Verify ID upload rejects file formats other than JPEG and PDF
- Row: 139
- Reason codes: R08

#### Pre-conditions

- Cell: F139

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H139

Before:

```text
Login: Authorized User account
Files: TDR-SH-004 (sample_id.png, sample_id.docx, sample.exe, oversized PDF)
```

After:

```text
Login: TDR-USR-002 (User role)
Files: TDR-SH-004 (sample_id.png, sample_id.docx, sample.exe, oversized PDF)
```

### TC-239

- Test case name: Verify optional fields can be left blank
- Row: 140
- Reason codes: R08

#### Pre-conditions

- Cell: F140

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H140

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-240

- Test case name: Verify Email Address field input
- Row: 141
- Reason codes: R08

#### Pre-conditions

- Cell: F141

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H141

Before:

```text
Login: Authorized User account
Email: valid / invalid format
```

After:

```text
Login: TDR-USR-002 (User role)
Email: valid / invalid format
```

### TC-241

- Test case name: Verify manual override of Stockholder Code is sent for Team Leader approval
- Row: 142
- Reason codes: R08, R09

#### Pre-conditions

- Cell: F142

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H142

Before:

```text
Login: Authorized User account
Override code: <unused code>
```

After:

```text
Login: TDR-USR-002 (User role)
Override code: <unused code>
```

#### Notes/Comments

- Cell: R142

Before:

```text
Scenario: TS-131
```

After:

```text
Scenario: TS-131
Decision 2026-10-13: Stockholder Code is mandatory free text, pre-filled from the stockholder sequence and editable; an edit is an override that needs Team Leader approval (STS-19).
```

### TC-242

- Test case name: Verify Team Leader can approve or reject a Stockholder Code override
- Row: 143
- Reason codes: R08

#### Test Data

- Cell: H143

Before:

```text
Login: Team Leader (T1 Approver) account
```

After:

```text
Login: TDR-USR-003 (Team Leader / T1 Approver)
```

### TC-243

- Test case name: Verify override with an existing Stockholder Code is rejected
- Row: 144
- Reason codes: R08

#### Test Data

- Cell: H144

Before:

```text
Login: Authorized User account
Override code: <existing code>
```

After:

```text
Login: TDR-USR-002 (User role)
Override code: <existing code>
```

### TC-244

- Test case name: Verify a company can be created as a separate stockholder record
- Row: 145
- Reason codes: R08

#### Test Data

- Cell: H145

Before:

```text
Login: Authorized User account
Stockholder name/TIN: same as an existing company
```

After:

```text
Login: TDR-USR-002 (User role)
Stockholder name/TIN: same as an existing company
```

### TC-245

- Test case name: Verify updating the stockholder record does not change the company record
- Row: 146
- Reason codes: R08

#### Test Data

- Cell: H146

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-246

- Test case name: Verify searching and viewing a stockholder
- Row: 147
- Reason codes: R08

#### Test Data

- Cell: H147

Before:

```text
Login: Authorized User account
Search: code / partial name
```

After:

```text
Login: TDR-USR-002 (User role)
Search: code / partial name
```

### TC-247

- Test case name: Verify updating a stockholder record
- Row: 148
- Reason codes: R08

#### Test Data

- Cell: H148

Before:

```text
Login: Authorized User account
New contact details
```

After:

```text
Login: TDR-USR-002 (User role)
New contact details
```

### TC-248

- Test case name: Verify tagging a stockholder as Inactive
- Row: 149
- Reason codes: R08

#### Test Data

- Cell: H149

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-249

- Test case name: Verify reports can filter by Active, Inactive, or Both
- Row: 150
- Reason codes: R08

#### Test Data

- Cell: H150

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-250

- Test case name: Verify exporting/printing a stockholder profile as PDF
- Row: 151
- Reason codes: R08

#### Test Data

- Cell: H151

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-251

- Test case name: Verify deleting a stockholder record
- Row: 152
- Reason codes: R08

#### Test Data

- Cell: H152

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-252

- Test case name: Verify adding a company share record with valid details
- Row: 153
- Reason codes: R08

#### Pre-conditions

- Cell: F153

Before:

```text
Authorized User is logged in; company exists
```

After:

```text
User-role account (TDR-USR-002) is logged in; company exists
```

#### Test Data

- Cell: H153

Before:

```text
Login: Authorized User account
Company code: <test company>
Stock type: Common
Authorized shares: 1,000,000
Par value: 1.00
```

After:

```text
Login: TDR-USR-002 (User role)
Company code: <test company>
Stock type: Common
Authorized shares: 1,000,000
Par value: 1.00
```

### TC-253

- Test case name: Verify company search and Company Name autofill
- Row: 154
- Reason codes: R08

#### Test Data

- Cell: H154

Before:

```text
Login: Authorized User account
Company code: <test company>
```

After:

```text
Login: TDR-USR-002 (User role)
Company code: <test company>
```

### TC-254

- Test case name: Verify searching a non-existing or inactive company
- Row: 155
- Reason codes: R08

#### Pre-conditions

- Cell: F155

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H155

Before:

```text
Login: Authorized User account
Company code: non-existing / inactive company
```

After:

```text
Login: TDR-USR-002 (User role)
Company code: non-existing / inactive company
```

### TC-255

- Test case name: Verify Stock Type dropdown uses the configured stock types
- Row: 156
- Reason codes: R08

#### Test Data

- Cell: H156

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-256

- Test case name: Verify mandatory fields on Add Company Share
- Row: 157
- Reason codes: R08

#### Pre-conditions

- Cell: F157

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H157

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-257

- Test case name: Verify Authorized Shares and Par Value input validation
- Row: 158
- Reason codes: R08

#### Pre-conditions

- Cell: F158

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H158

Before:

```text
Login: Authorized User account
Authorized shares: 0 / -1 / ABC / 10.5
Par value: 0 / -1 / ABC
```

After:

```text
Login: TDR-USR-002 (User role)
Authorized shares: 0 / -1 / ABC / 10.5
Par value: 0 / -1 / ABC
```

### TC-258

- Test case name: Verify Authorized Capital Stock is computed automatically
- Row: 159
- Reason codes: R08

#### Test Data

- Cell: H159

Before:

```text
Login: Authorized User account
Authorized shares: 1,000,000
Par value: 1.50
```

After:

```text
Login: TDR-USR-002 (User role)
Authorized shares: 1,000,000
Par value: 1.50
```

### TC-259

- Test case name: Verify recomputation when Authorized Shares or Par Value changes before saving
- Row: 160
- Reason codes: R08

#### Test Data

- Cell: H160

Before:

```text
Login: Authorized User account
Change par value: 1.50 to 2.00
```

After:

```text
Login: TDR-USR-002 (User role)
Change par value: 1.50 to 2.00
```

### TC-260

- Test case name: Verify computation with large numbers and decimals
- Row: 161
- Reason codes: R08

#### Test Data

- Cell: H161

Before:

```text
Login: Authorized User account
Authorized shares: 999,999,999
Par value: 0.01 / 0.333
```

After:

```text
Login: TDR-USR-002 (User role)
Authorized shares: 999,999,999
Par value: 0.01 / 0.333
```

### TC-261

- Test case name: Verify autofill/autocompute share fields are read-only
- Row: 162
- Reason codes: R08

#### Test Data

- Cell: H162

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-262

- Test case name: Verify a company can have multiple company share records, one per stock type
- Row: 163
- Reason codes: R08

#### Test Data

- Cell: H163

Before:

```text
Login: Authorized User account
Stock type: Preferred
```

After:

```text
Login: TDR-USR-002 (User role)
Stock type: Preferred
```

### TC-263

- Test case name: Verify duplicate stock type for the same company is rejected
- Row: 164
- Reason codes: R08

#### Test Data

- Cell: H164

Before:

```text
Login: Authorized User account
Stock type: Common
```

After:

```text
Login: TDR-USR-002 (User role)
Stock type: Common
```

### TC-264

- Test case name: Verify certificate numbering starts at 1 for each share class/series
- Row: 165
- Reason codes: R06, R08

#### Pre-conditions

- Cell: F165

Before:

```text
New company share records created for Common and Preferred
```

After:

```text
New company share records created for Common and Preferred; no starting point configured in Stock Certificate Configuration
```

#### Test Data

- Cell: H165

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

#### Expected Result

- Cell: J165

Before:

```text
Next Certificate No. starts at 1 for each share class/series; other 'Next' numbers autofill correctly.
```

After:

```text
Next Certificate No. starts at 1 for each share class/series (default when no starting point is configured); other 'Next' numbers autofill correctly.
```

#### Notes/Comments

- Cell: R165

Before:

```text
Scenario: TS-136
```

After:

```text
Scenario: TS-136
Per STS-21: sequences start at 1. A configured starting point (STS-23) overrides this default; see TC-153.
```

### TC-265

- Test case name: Verify certificate numbering is independent per share class/series
- Row: 166
- Reason codes: R08

#### Test Data

- Cell: H166

Before:

```text
Login: User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-266

- Test case name: Verify editing company share details is not allowed on the maintenance page
- Row: 167
- Reason codes: R08

#### Test Data

- Cell: H167

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-267

- Test case name: Verify the user is informed to use the Amendment module
- Row: 168
- Reason codes: R08

#### Test Data

- Cell: H168

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-268

- Test case name: Verify viewing company share records
- Row: 169
- Reason codes: R08

#### Test Data

- Cell: H169

Before:

```text
Login: Authorized User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-269

- Test case name: Verify available authorized and outstanding shares update after a transaction
- Row: 170
- Reason codes: R08

#### Test Data

- Cell: H170

Before:

```text
Login: User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-270

- Test case name: Verify redeemed shares update after a redemption
- Row: 171
- Reason codes: R08

#### Test Data

- Cell: H171

Before:

```text
Login: User account
```

After:

```text
Login: TDR-USR-002 (User role)
```

### TC-278

- Test case name: Verify add, change and delete rights on maintenance modules for each role
- Row: 179
- Reason codes: R04

#### Description

- Cell: E179

Before:

```text
Validate maintenance-module rights (Company Profile, Stockholder, Company Share, Stock Type, Certificate Numbering) against the approved access matrix.
```

After:

```text
Validate maintenance-module rights (Company Profile, Stockholder, Company Share) against the approved access matrix.
```

#### Test Data

- Cell: H179

Before:

```text
Login: TDR-USR-001 to TDR-USR-005
Records: TDR-COM-001, TDR-SH-001, TDR-CS-001, TDR-STK-001
```

After:

```text
Login: TDR-USR-001 to TDR-USR-005
Records: TDR-COM-001, TDR-SH-001, TDR-CS-001
```

#### Notes/Comments

- Cell: R179

Before:

```text
Scenario: TS-139
```

After:

```text
Scenario: TS-139
Stock Type and Certificate Numbering are Stock Transfer Configuration (Admin) and are covered by TC-271.
```

### TC-292

- Test case name: Verify the Delete button for the uploaded ID is enabled only when a file is uploaded
- Row: 193
- Reason codes: R08

#### Pre-conditions

- Cell: F193

Before:

```text
Authorized User is logged in
```

After:

```text
User-role account (TDR-USR-002) is logged in
```

#### Test Data

- Cell: H193

Before:

```text
Login: Authorized User account
File: TDR-SH-004 (sample_id.jpg)
```

After:

```text
Login: TDR-USR-002 (User role)
File: TDR-SH-004 (sample_id.jpg)
```

## Addendum (2026-10-13): Company Profile follow-up

Changes after validation against the dev app. Rows are unchanged (111, 112, 127).

| Test Case ID | Fields changed | Reason |
| --- | --- | --- |
| TC-210 | Test Case name, Description, Pre-conditions, Test Data, Test Steps, Expected Result, Notes/Comments | Duplicate guard exists on Company Code only; Company Name, TIN and SEC Reg No. are not checked. |
| TC-211 | Test Case name, Description, Test Data, Test Steps, Expected Result, Notes/Comments | One field per officer (President, Corporate Secretary, Assistant Secretary) and per address (Business, Principal); there are no repeating lists. Now automated instead of Blocked. |
| TC-226 | Test Case name, Description, Pre-conditions, Test Steps, Expected Result, Notes/Comments | Companies cannot be deleted, only activated/deactivated; verified by the status/icon change. Now automated instead of Blocked. |

Open items: the User role only gets View on an inactive company (no Activate action), and the effect of Inactive on transactions stays Blocked under TC-225 until the Transaction module exists.

### Removed: TC-206 (2026-10-13)

TC-206 "Verify Company Code is auto-assigned from its own sequence" was deleted from the Test Case sheet: Company Code is free text, so there is nothing to verify. Other test case IDs were not changed; rows after 107 moved up by one. TC-207 and TC-229 (code sequence independence) remain Blocked for the same reason.


## Update 2: PingOne sign-in flow (R14)

The system has no "Log in with SSO" button. Opening the system URL redirects the user to the PingOne sign-in page automatically; a user with an active session or token skips PingOne and lands in STS directly.

### TC-182 (row 83)

#### Pre-conditions

- Cell: F83

Before:

```text
User has an active PingOne account assigned to the app; OIDC is configured
```

After:

```text
User has an active PingOne account assigned to the app; OIDC is configured; user is not signed in (no active session or token)
```

#### Test Steps

- Cell: I83

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter valid company credentials on the PingOne page
4. Click Sign On
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter valid company credentials on the PingOne page
3. Click Sign On
```

### TC-183 (row 84)

#### Pre-conditions

- Cell: F84

Before:

```text
User has an active PingOne account assigned to the app; SAML is configured
```

After:

```text
User has an active PingOne account assigned to the app; SAML is configured; user is not signed in (no active session or token)
```

#### Test Steps

- Cell: I84

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter valid company credentials on the PingOne page
4. Click Sign On
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter valid company credentials on the PingOne page
3. Click Sign On
```

### TC-184 (row 85)

#### Test Steps

- Cell: I85

Before:

```text
1. Sign in to another PingOne-connected app
2. Open the system URL in the same browser
3. Click "Log in with SSO"
```

After:

```text
1. Sign in to the system or another PingOne-connected app in the browser
2. In the same browser, open the system URL
```

#### Expected Result

- Cell: J85

Before:

```text
User is logged in automatically without being asked for credentials again.
```

After:

```text
The PingOne sign-in page is skipped: the system opens directly and the user is not asked for credentials again.
```

### TC-185 (row 86)

#### Test Steps

- Cell: I86

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter valid credentials
4. Complete the MFA challenge
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter valid credentials
3. Complete the MFA challenge
```

### TC-186 (row 87)

#### Test Steps

- Cell: I87

Before:

```text
1. Open a protected page URL directly in the browser
2. Complete SSO login on PingOne
```

After:

```text
1. Open a protected page URL directly in the browser (the user is automatically redirected to the PingOne sign-in page)
2. Enter valid credentials and click Sign On
```

### TC-187 (row 88)

#### Test Steps

- Cell: I88

Before:

```text
1. Log in via SSO
2. Review the visible menus and features
3. Open an admin-only page
```

After:

```text
1. Open the system URL and sign in on the PingOne page (the sign-in is skipped when the user already has an active session)
2. Review the visible menus and features
3. Open an admin-only page
```

### TC-188 (row 89)

#### Test Steps

- Cell: I89

Before:

```text
1. Log in via SSO
2. Review the visible menus and features
```

After:

```text
1. Open the system URL and sign in on the PingOne page (the sign-in is skipped when the user already has an active session)
2. Review the visible menus and features
```

### TC-189 (row 90)

#### Test Steps

- Cell: I90

Before:

```text
1. Log in via SSO as a User-role user
2. Enter an admin-only URL in the browser address bar
```

After:

```text
1. Open the system URL as a User-role user and sign in on the PingOne page (the sign-in is skipped when the user already has an active session)
2. Enter an admin-only URL in the browser address bar
```

### TC-190 (row 91)

#### Test Steps

- Cell: I91

Before:

```text
1. Log in via SSO
2. Review the visible menus and features
```

After:

```text
1. Open the system URL and sign in on the PingOne page (the sign-in is skipped when the user already has an active session)
2. Review the visible menus and features
```

### TC-191 (row 92)

#### Test Steps

- Cell: I92

Before:

```text
1. Navigate to the system URL
2. Log in via SSO
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Sign in on the PingOne page
```

### TC-192 (row 93)

#### Test Steps

- Cell: I93

Before:

```text
1. Log out of the system
2. As Admin, change the user's role to Admin in STS User Management
3. Log in again as the user via SSO
4. Review the visible menus and features
```

After:

```text
1. Log out of the system
2. As Admin, change the user's role to Admin in STS User Management
3. Open the system URL again and sign in as the user (the PingOne page is skipped when the session is still active)
4. Review the visible menus and features
```

### TC-193 (row 94)

#### Test Steps

- Cell: I94

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter a valid username and wrong password
4. Click Sign On
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter a valid username and wrong password
3. Click Sign On
```

### TC-194 (row 95)

#### Test Steps

- Cell: I95

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter an unregistered username and any password
4. Click Sign On
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter an unregistered username and any password
3. Click Sign On
```

### TC-195 (row 96)

#### Test Steps

- Cell: I96

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Enter the disabled account's credentials
4. Click Sign On
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Enter the disabled account's credentials
3. Click Sign On
```

### TC-196 (row 97)

#### Test Steps

- Cell: I97

Before:

```text
1. Navigate to the system URL
2. Log in via SSO with the unassigned account
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Sign in on the PingOne page with the unassigned account
```

### TC-197 (row 98)

#### Test Steps

- Cell: I98

Before:

```text
1. Navigate to the system URL
2. Click "Log in with SSO"
3. Click Cancel or the browser Back button on the PingOne page
```

After:

```text
1. Navigate to the system URL (the user is automatically redirected to the PingOne sign-in page)
2. Click Cancel or the browser Back button on the PingOne page
```

#### Expected Result

- Cell: J98

Before:

```text
User returns to the login page with no error crash and no partial session created.
```

After:

```text
User is not signed in and gets no access to the system; no error crash and no partial session is created.
```

### TC-198 (row 99)

#### Test Steps

- Cell: I99

Before:

```text
1. Simulate PingOne being unreachable
2. Navigate to the system URL
3. Click "Log in with SSO"
```

After:

```text
1. Simulate PingOne being unreachable
2. Navigate to the system URL
```

### TC-199 (row 100)

#### Test Steps

- Cell: I100

Before:

```text
1. Capture a valid login callback
2. Modify, expire, or replay the token/assertion
3. Submit it to the system callback endpoint
```

After:

```text
1. Open the system URL and capture a valid login callback
2. Modify, expire, or replay the token/assertion
3. Submit it to the system callback endpoint
```

### TC-200 (row 101)

#### Test Steps

- Cell: I101

Before:

```text
1. Start SSO login
2. Alter the state parameter in the callback URL
3. Submit the callback
```

After:

```text
1. Open the system URL (the browser is redirected to PingOne)
2. Alter the state parameter in the callback URL
3. Submit the callback
```

### TC-201 (row 102)

#### Expected Result

- Cell: J102

Before:

```text
User remains logged out and protected pages redirect to the login page.
```

After:

```text
User remains logged out and protected pages redirect to the PingOne sign-in page.
```

### TC-202 (row 103)

#### Test Steps

- Cell: I103

Before:

```text
1. Log in via SSO
2. Stay idle beyond the configured timeout
3. Try to perform any action
```

After:

```text
1. Open the system URL and sign in on the PingOne page (the sign-in is skipped when the user already has an active session)
2. Stay idle beyond the configured timeout
3. Try to perform any action
```

### TC-203 (row 104)

#### Test Steps

- Cell: I104

Before:

```text
1. Navigate to the system URL
2. Review the login page
```

After:

```text
1. Navigate to the system URL
2. Review the page the browser lands on
```

#### Expected Result

- Cell: J104

Before:

```text
Only the SSO login option is shown; there is no local username/password form.
```

After:

```text
The user is redirected to the PingOne sign-in page only; the system has no local username/password form.
```
