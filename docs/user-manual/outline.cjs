// Structure and texts of the user manual. Each { type: 'steps', id } block inserts a recorded procedure
// (steps/<id>.json + screenshots/<id>/); `rename: { <step index>: 'text' }` rewords a recorded step, `drop: [i]` leaves
// one out, `noImage: [i]` keeps the step without its screenshot. Rebuild with: node docs/user-manual/build-manual.cjs

const W = 9746; // text width (DXA)

module.exports = {
  version: '1.0',
  date: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
  author: 'QA',
  subtitle: 'Step-by-step procedures with screenshots for every page of the system: master data, transactions, approvals, printing, posting, inquiry, reports and administration.',
  environmentNote: 'Screenshots were taken in the Development environment with sample data (Sample Corporation). Reference numbers, counts and dates on your screen will differ.',

  // Wording of recorded procedures, by procedure id (same keys as a steps block: rename, drop, fields, noImage).
  stepOptions: {
    '01-side-menu': { drop: [0, 1, 2] },
    '08-sub-add': { drop: [8, 9], fields: { 4: ['Stockholder (type the code or name)'], 6: ['Stock type', 'Stock source', 'Subscription type', 'Number of shares', 'Payment amount (first payment)'], 10: ['OR number'] },
      rename: { 0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose the transaction type **Subscription**.', 5: 'Pick the stockholder in the list.',
        6: 'Fill in the subscription. The price per share is the par value; the total subscription amount is computed. Click **Add Payment** to record a payment made with the subscription:',
        7: 'Click **Choose date** under the payment, pick the payment date in the calendar and click **OK**.',
        11: 'Click **Attach File** under the payment and choose the proof of payment.', 12: 'Under **Supporting Documents**, click **Attach File** and choose the signed subscription agreement.',
        13: 'Click **Submit Transaction**.' } },
    '07-tx-find': { rename: { 1: 'Open the **Companies** tab ...', 2: '... and click a transaction type (here **Direct issue**) to list that type.' } },
    '07-tx-open': { rename: { 0: 'Click **Actions** on the transaction\'s row.' } },
    '10-final': { fields: { 2: ['Comments'], 4: ['Remarks (required)'] },
      rename: { 0: 'Click **Approvals** in the side menu.', 1: 'Click **Review →** on the transaction (the 1st Level Approver has already endorsed it).', 3: 'Click **Approve**.', 5: 'Click **Approve** to confirm. Transactions with an override or exception (such as voiding) always ask for remarks.' } },
    '13-rep-add': { fields: { 5: ['Replacement reason', 'Remarks'] },
      rename: { 0: 'On the Transactions page, open the **Certificates** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose **Replacement**.', 4: 'In **Source certificate**, pick the certificate to replace (its holder, shares and stock type are shown).',
        5: 'Choose the reason (Lost/Destroyed, Damaged/Mutilated, ...) and add remarks:', 6: 'Click **Attach File** and choose the supporting document (e.g. affidavit of loss).', 7: 'Click **Replace**.' } },
    '13-rep-print': { rename: { 0: 'On the Transactions page, open the **Certificates** tab ...', 1: '... and the **Replacement** list.', 2: 'Click **Actions** on the replacement.', 4: 'Check the print option, print date and signatories, then click **Preview**.', 5: 'Click **Print Certificate**.', 6: 'Click **Close**.' } },
    '13-rep-audit': { rename: { 0: 'On the Transactions page, open the **Certificates** tab ...', 1: '... and the **Replacement** list.', 2: 'Click **Actions** on the replacement.' } },
    '14-void-add': { fields: { 6: ['Certificate no. or stockholder (type it)'], 8: ['Remarks / reason for voiding'] },
      rename: { 0: 'On the Transactions page, open the **Certificates** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose **Voiding**.',
        4: 'Choose what to void: **Specific document** (a single stock certificate) or **Batch** (a whole transaction by its reference no.).', 5: 'Click **Search Certificate**.', 7: 'Pick the certificate in the list.', 9: 'Click **Void**. The request is sent for approval at once.' } },
    '15-red-add': { fields: { 6: ['Certificate no. (type it)'], 8: ['Shares to redeem', 'Redemption price per share'] },
      rename: { 0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose **Redemption**. The redemption type is **Reissuable** (shares go to treasury) unless you choose another one.',
        4: 'Open the **Stock type** list (only redeemable stock types) ...', 5: '... and select the stock type.', 7: 'Pick the certificate in the list. Add more certificates with the add button under the table.',
        9: 'Click **Attach File** and choose the board resolution (PDF).', 10: 'Check the summary (shares before and after) and click **Submit transaction**.' } },
    '15-red-submit': { rename: { 0: 'Open the redemption (click its reference no. on the Transactions page) and click **Submit for Approval**.' } },
    '16-amd-add': { drop: [5, 6, 10, 11, 12, 13], fields: { 8: ['Amended address', 'Remarks / SEC approval reference'] },
      rename: { 0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose **Amendment**.',
        4: 'Click **SEC approval date**, pick the date in the calendar and click **OK**.', 7: 'Tick what is amended: **Company name**, **Company Address** and / or **Company Shares** (authorized shares, par value). The fields for it appear.',
        9: 'Upload the supporting documents with each **Upload** button (SEC certificate, amended articles, board resolution, ...).', 14: 'Click **Add**.' } },
    '16-amd-history': { fields: { 3: ['Company code'] },
      rename: { 0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose **Amendment**.', 3: 'Type the company code:', 4: 'Click **Search**.', 6: 'Click **Actions** on an amendment in the History table.' } },
    '18-reprint': { rename: { 1: 'On the Transactions page, open the **Companies** tab ...', 2: '... and the list of the transaction that issued the certificate (here **Direct issue**).', 3: 'Click **Actions** on the posted transaction.' } },
    '19-print-tx': { rename: { 0: 'On the Transactions page, open the **Companies** tab ...', 1: '... and the list of the transaction\'s type (here **Transfer**).', 2: 'Click **Actions** on the transaction.' } },
    '20-tx-history': { drop: [0], rename: { 1: 'In the side menu, open **Inquiry** and click **Transaction History**.', 4: 'Optionally enter a stockholder or a certificate no. and tick the transaction types, then click **Search**.' } },
    '20-cert-history': { drop: [0], fields: { 3: ['Certificate no.', 'Stock type'] }, rename: { 1: 'In the side menu, open **Inquiry** and click **Stock Certificate History**.', 3: 'Enter the certificate number and choose its stock type:', 4: 'Click **Search**.' } },
    '22-audit': { drop: [0], fields: { 5: ['Search text'] },
      rename: { 1: 'In the side menu, open **Reports** and click **Activity Audit Trail**.', 3: 'Click the **Search in** list (User) ...', 4: '... and choose **User**, **Action** or **Entity** (a reference no. or record code).', 6: 'Click **Search**.', 8: 'Click **Actions** on an entry.' } },
    '23-user-add': { fields: { 3: ['Email (company email)', 'Name'] }, rename: { 1: 'In **Settings > Users & Roles**, click **Manage user list**.', 2: 'Click **Add a user**.', 4: 'Click the **Role** field.' } },
    '23-user-edit': { rename: { 1: 'Click the edit (pencil) icon on the user\'s row.' } },
    '24-role-view': { drop: [1, 2, 3, 4], rename: { 5: 'Find the role (use **Prev** / **Next** to page through the table) and click **Actions** on its row.' } },
    '24-role-add': { fields: { 1: ['Name', 'Description'] }, rename: { 0: 'In **Settings > Users & Roles**, click **Add role** above the Roles table.', 1: 'Enter the role\'s name (must be unique) and a description:' } },
    '25-stock-type': { drop: [0], fields: { 4: ['Stock type', 'Stock code'] }, rename: { 1: 'In the side menu, open **Settings** and click **Stock Types**.', 3: 'Click **Add stock type**.' } },
    '26-numbering': { rename: { 1: 'Click the **Company** filter ...', 2: '... and pick the company.' } },
  },

  parts: [
    // =====================================================================================================================
    {
      label: 'Part I', title: 'Getting started',
      intro: ['What the system does, who does what, and how to find your way around the screens.'],
      chapters: [
        {
          title: 'About the system',
          intro: [
            'The AP Stock Transfer System (STS) keeps the stock and transfer book of the companies in the group: the companies and their authorized shares, the stockholders, and every transaction that changes who holds which shares (subscriptions, issuances, transfers, replacements, voiding, redemptions and company amendments). It prints the stock certificates, keeps every change in an audit trail and produces the stock and transfer reports.',
            { type: 'h3', text: 'Maker and checker' },
            'Every change is prepared by one person and checked by another. A **User** (Stock Transfer Officer) prepares the record or transaction; a **1st Level Approver** reviews it and approves, returns or rejects it; transactions that need a second sign-off go on to a **2nd Level Approver**. Only the 1st Level Approver **posts** an approved transaction, which makes it final in the stock and transfer book. Nobody can approve their own work.',
            { type: 'table', headers: ['Step', 'Who', 'What happens'], widths: [2000, 2400, W - 4400], rows: [
              ['Prepare', 'User', 'Encodes the record or transaction and saves it (and, for certificates, prints them). Saving or printing sends it for approval.'],
              ['Review (level 1)', '1st Level Approver', 'Opens it in Approvals and approves, returns (for correction) or rejects it.'],
              ['Review (level 2)', '2nd Level Approver', 'Only for transactions that need a final sign-off (e.g. voiding): approves, returns or rejects it.'],
              ['Post', '1st Level Approver', 'Posts the approved transaction: the shares move and the certificates become official.'],
              ['Correct', 'User', 'A returned item comes back to the User, who corrects it and clicks Resubmit for Approval.'],
            ] },
            { type: 'h3', text: 'Key terms' },
            { type: 'table', headers: ['Term', 'Meaning'], widths: [2600, W - 2600], rows: [
              ['Company', 'An issuer whose shares the system keeps (Maintenance > Companies).'],
              ['Company share record', 'A stock type of a company (e.g. Common) with its authorized shares and par value (Maintenance > Company Shares).'],
              ['Stockholder', 'A person or corporation that holds or subscribes shares (Maintenance > Stockholders).'],
              ['Subscription', 'An agreement to buy new shares, paid in one or more payments. Once fully paid and approved, a certificate can be issued from it.'],
              ['Direct issue', 'The issue of new share certificates to stockholders (new shares or from a fully paid subscription).'],
              ['Transfer', 'Moving shares from one stockholder to another (sale, donation, ...). The source certificate is cancelled and new ones are printed.'],
              ['Replacement', 'A new certificate for a lost, damaged or mutilated one, with the same shares.'],
              ['Voiding', 'Cancelling a certificate or a transaction.'],
              ['Redemption', 'The company buying back redeemable shares.'],
              ['Amendment', 'A change to the company record after approval by the SEC (name, authorized shares, ...).'],
              ['Posting', 'The final step that makes an approved transaction official in the stock and transfer book.'],
              ['Reference no.', 'The number the system gives each transaction: SUB- (subscription), DIR- (direct issue), TRF- (transfer), REP- (replacement), VOID- (voiding), RED- (redemption), AMD- (amendment), MDM- (new master data request).'],
            ] },
          ],
        },
        {
          title: 'Signing in and finding your way',
          intro: ['The system runs in the web browser. You sign in with your company account; what you can see and do depends on the role(s) the Admin has given you (see Part VII).'],
          sections: [
            { title: 'Sign in', who: 'All users', content: [
              'You open the system through the AboitizPower MyApps portal, which signs you in with your company account (Ping Identity).',
              { type: 'manualSteps', steps: [
                { text: 'Open **https://myapps.aboitizpower.com/myapps/#** in Google Chrome or Microsoft Edge.' },
                { text: 'On the **Sign On** page, type your company **username**, then click **Sign On with Biometrics** (fingerprint, face or Windows Hello on this computer) or **Sign On with PingID** (approve the request in the PingID app on your phone).',
                  image: '00-sign-in-portal/01-sign-on.jpg' },
                { text: 'The MyApps page lists the applications you may use. Under **All Applications**, click **Stock Transfer System** to work in the live system, or **UAT - Stock Transfer System** for user acceptance testing.',
                  image: '00-sign-in-portal/02-myapps.jpg',
                  note: 'Click the star on a tile (or drag it) to keep it under Favorites. If you do not see the Stock Transfer System tiles, ask your administrator for access. "Stock Transfer System - Dev" is the project team\'s development copy: do not use it for real work.' },
                { text: 'The Stock Transfer System opens on the **Transactions** page. Your name and role(s) are shown at the top right.', image: '01-sign-in/02.jpg' },
              ] },
            ] },
            { title: 'The screen layout', who: 'All users', content: [{ type: 'steps', id: '01-layout' }] },
            { title: 'Use the side menu', who: 'All users', content: [{ type: 'steps', id: '01-side-menu', drop: [0, 1, 2],
              rename: { 3: '>Click **Inquiry**, **Reports** or **Settings** to open the list of their pages, then click a page name to open it.' } }] },
            { title: 'Notifications', who: 'All users', content: [
              'The system notifies you in the app whenever something needs your action or something you prepared moves on: a request waiting for your review, an approval, a return, a posting.',
              { type: 'steps', id: '01-notifications', rename: { 0: 'Click the **bell** at the top right.' } },
            ] },
            { title: 'Sign out', who: 'All users', content: [{ type: 'steps', id: '01-sign-out' }] },
          ],
        },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part II', title: 'Maintenance (master data)',
      intro: ['Companies, their share records and the stockholders must exist before any transaction can be made. Maintenance has one tab for each: Companies, Stockholders and Company Shares. New records and changes are approved by the 1st Level Approver before they can be used.'],
      chapters: [
        {
          title: 'Companies',
          sections: [
            { title: 'Add a company', who: 'User', content: [{ type: 'steps', id: '03-company-add', drop: [8],
              fields: {
                5: ['Company code', 'Registered corporate name', 'Business name', 'Nature of business'],
                9: ['Incorporation date (MM/DD/YYYY)'],
                11: ['No. of board seats', 'Fiscal year end', 'Annual meeting', 'SEC registration no.', 'TIN (12 digits)', 'President', 'Corporate Secretary', 'Assistant Corporate Secretary', 'Principal office address', 'Business address', 'Remarks'],
              },
              rename: {
                0: 'Click **Maintenance** in the side menu.', 1: 'Open the **Companies** tab.', 2: 'Click **Add a record** ...', 3: '... and choose **Companies**.',
                6: 'Click the **Incorporation date** field. A calendar opens.', 7: 'To type the date instead of picking it, click the pencil icon (**Switch to input**).',
                10: 'Click **OK**.', 11: 'Fill in the rest of the form. Tick **Business Address Same as Principal Office Address** when both are the same.',
              } },
              { type: 'note', text: 'Records are never deleted. A company created by mistake is deactivated instead.' }] },
            { title: 'Find and view a company', who: 'All users', content: [{ type: 'steps', id: '03-company-find', fields: { 1: ['Company (code or name)'] },
              rename: { 0: 'In **Maintenance**, open the **Companies** tab.', 1: 'Type the company code or name in the filter.', 3: 'Click **Actions** on the company\'s row.' } }] },
            { title: 'Edit a company', who: 'User', content: [{ type: 'steps', id: '03-company-edit', rename: { 0: 'Find the company (see above) and click **Actions** on its row.' } }] },
            { title: 'Deactivate a company', who: 'User', content: [{ type: 'steps', id: '03-company-deactivate', rename: { 0: 'Find the company and click **Actions** on its row.' } }] },
          ],
        },
        {
          title: 'Company shares',
          intro: ['A company share record gives a company a stock type (Common, Preferred, Redeemable Preferred, ...) with its authorized number of shares and par value. Shares can only be subscribed, issued or transferred for a stock type the company has a share record for. The record also keeps the running balances: subscribed, issued (paid-up), redeemed and treasury shares.'],
          sections: [
            { title: 'Add a company share record', who: 'User', content: [{ type: 'steps', id: '04-share-add', fields: { 4: ['Stock type', 'Authorized No. of Shares', 'Par value (₱)'] },
              rename: { 0: 'In **Maintenance**, open the **Company Shares** tab and click **Add a record** ...', 1: '... and choose **Company Shares**.', 4: 'Choose the **Stock type** and enter the authorized shares and par value from the SEC-approved Articles of Incorporation:' } },
              { type: 'note', text: 'The share balances (subscribed, paid-up, redeemed, treasury) start at 0 and are kept by the system from then on. Each new share record starts its own certificate number sequence at 1.' }] },
            { title: 'Find and view company shares', who: 'All users', content: [{ type: 'steps', id: '04-share-view', fields: { 1: ['Company (code or name)'] },
              rename: { 0: 'In **Maintenance > Company Shares**, click **Clear** to empty the filters.', 1: 'Type the company code or name in the filter.', 4: 'Click **Actions** on a share record.' } }] },
          ],
        },
        {
          title: 'Stockholders',
          sections: [
            { title: 'Add a stockholder', who: 'User', content: [
              'A stockholder is either an **Individual** or a **Corporate** holder. The stockholder code is typed in by you; the name of an individual is written as Last name, First name, Middle name.',
              { type: 'steps', id: '05-holder-add', fields: { 4: ['Stockholder code', 'Name (Last, First, Middle)', 'TIN (12 digits)', 'Address', 'Email', 'Remarks'] },
                rename: { 0: 'In **Maintenance**, open the **Stockholders** tab and click **Add a record** ...', 1: '... and choose **Stockholders**.', 3: 'Choose the stockholder type: **Individual** or **Corporate**.',
                  5: 'In **Nationality**, open the list and pick the nationality (here **Filipino**). Tick **Resident alien** when it applies, and add up to two IDs (ID type, number and a scan) if available.' } },
              { type: 'note', text: 'For a company that redeems shares into treasury, add a Corporate stockholder named "<company name> (TREASURY)".' },
            ] },
            { title: 'Find, view and edit a stockholder', who: 'All users (Edit: User)', content: [{ type: 'steps', id: '05-holder-find', drop: [6, 7], fields: { 0: ['Stockholder (code or name)'] },
              rename: { 0: 'In **Maintenance > Stockholders**, type the stockholder code or name in the filter.', 3: 'Click **Actions** on the stockholder\'s row.' } }] },
          ],
        },
        {
          title: 'Approving new master data',
          intro: ['New companies, stockholders and company share records (and changes to them) are requests (MDM-...) in the 1st Level Approver\'s Approvals page, under Company creation, Stockholder creation and Company share creation. They can be used once endorsed.'],
          sections: [
            { title: 'Endorse or return a master data request', who: '1st Level Approver', content: [
              { type: 'steps', id: '06-mdm-review', fields: { 4: ['Note for the encoder'] },
                rename: { 0: 'Click **Approvals** in the side menu, then **Company creation** (or **Stockholder creation** / **Company share creation**).', 1: 'Click **Review →** on the request.', 3: 'Optionally type a note for the encoder.', 5: 'Click **Endorse**.' } },
              'To send it back for correction instead, click **Return to encoder** and give the reason. The encoder is notified, corrects the record and resubmits it.',
            ] },
          ],
        },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part III', title: 'Transactions',
      intro: ['Every change to who holds which shares is a transaction. The User prepares it on the Transactions page; it then goes through approval and posting.'],
      chapters: [
        { title: 'The Transactions page', sections: [
          { title: 'Find a transaction', who: 'All users', content: [{ type: 'steps', id: '07-tx-find' }] },
          { title: 'Open a transaction', who: 'All users', content: [{ type: 'steps', id: '07-tx-open' }] },
        ] },
        { title: 'Subscriptions', intro: ['A subscription records a stockholder\'s agreement to buy new shares and the payments made for them. It must be fully paid and approved before a certificate can be issued from it.'], sections: [
          { title: 'Add a subscription', who: 'User', content: [{ type: 'steps', id: '08-sub-add' }] },
          { title: 'Record a payment', who: 'User', content: [
            'Payments can be recorded while the subscription is Draft. Find the subscription on the Transactions page (Companies tab, Subscription).',
            { type: 'steps', id: '08-sub-payment', drop: [4, 5], fields: { 2: ['Payment amount'], 6: ['OR number'] },
              rename: { 0: 'Click **Actions** on the subscription\'s row.', 1: 'Select **Record Payment**. The payments made so far are listed above the new payment.',
                3: 'Click **Choose date**, pick the payment date in the calendar and click **OK**.',
                7: 'Click **Attach File** and choose the proof of payment (PDF or image).', 8: 'Click **Record Payment**.' } },
          ] },
          { title: 'Submit a subscription for approval', who: 'User', content: [
            'Once the subscription is fully paid, it is sent to the 1st Level Approver. A certificate can only be issued from it after approval.',
            { type: 'steps', id: '08-sub-submit', rename: { 0: 'On the Transactions page, open the **Companies** tab and the **Subscription** list.', 1: 'Click **Actions** on the subscription\'s row.' } },
          ] },
        ] },
        { title: 'Direct issue (certificate issuance)', intro: ['A direct issue gives stockholders new certificates, either for new shares or for a fully paid, approved subscription. Printing the certificate submits the issue for approval; after approval the 1st Level Approver posts it.'], sections: [
          { title: 'Issue a certificate', who: 'User', content: [
            { type: 'steps', id: '09-di-add', drop: [12, 13, 15, 16, 18, 19], fields: { 4: ['Remarks'], 6: ['Stockholder (type the code or name)'], 10: ['Paid shares'] },
              rename: {
                0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose the transaction type **Direct issue**.',
                5: 'Under **Issuance Kind**, choose **New** (new shares) or **Fully paid subscription** (to issue the certificate of an approved, fully paid subscription; then pick it in **Source subscription** and its stockholder and shares are filled in).',
                7: 'Pick the stockholder in the list.', 8: 'In **Stock type**, open the list ...', 9: '... and select the stock type. The par value is filled in from the company share record.',
                11: 'Click **DST Payment Date**, pick the date in the calendar and click **OK**.', 14: 'Do the same for **Certificate Issuance Date** ...', 17: '... and **Meeting Date**.',
                20: 'Under **Documents to Upload**, click **Attach File** and choose the supporting document (PDF; or click **Add Google Drive Link**). To issue to more stockholders, click **Add Another Issuance** and fill in one line each.',
                21: 'Click **Save**.' } },
          ] },
          { title: 'Print the certificate', who: 'User', content: [
            'Printing gives the certificate its number and sends the direct issue to the 1st Level Approver.',
            { type: 'steps', id: '09-di-print', rename: { 0: 'On the Transactions page, open the **Companies** tab ...', 1: '... and the **Direct issue** list.', 2: 'Click **Actions** on the direct issue\'s row.',
              4: 'Check the print option (**System template** or **Pre-printed form**), the print date and the signatories (filled in from the company officers; **Add signatory** for more), then click **Preview**.',
              5: 'Check the preview and click **Print Certificate**. The certificate opens for printing in a new tab.', 6: 'Click **Close**.' } },
          ] },
        ] },
        { title: 'Share transfer', intro: ['A transfer moves shares from one stockholder to another. The source certificate is cancelled; a new certificate is printed for each transferee and, for a partial transfer, a balance certificate for the transferor.'], sections: [
          { title: 'Prepare a transfer', who: 'User', content: [{ type: 'steps', id: '12-transfer-add',
            fields: { 6: ['Source certificate no. (type it)'], 8: ['Shares to transfer', 'Transferee (type the code or name)'], 10: ['Shares received by the transferee'], 13: ['Deed of transfer'] },
            rename: {
              0: 'On the Transactions page, open the **Companies** tab.', 1: 'Click **Add a transaction**.', 2: 'Choose the transaction type **Transfer**. The transfer kind is **Sale** unless you choose another one.',
              4: 'Open the **Stock type** list ...', 5: '... and select the stock type.', 7: 'Pick the certificate in the list. Its holder and shares are shown.',
              9: 'Pick the transferee in the list. Add more source certificates or transferees with the add buttons under each table.',
              12: 'Under the documents, click **Attach File** and choose the deed of transfer (PDF).', 14: 'Click **Save**.',
            } }] },
          { title: 'Print the new certificates', who: 'User', content: [{ type: 'steps', id: '12-transfer-print',
            rename: { 0: 'On the Transactions page, open the **Companies** tab ...', 1: '... and the **Transfer** list.', 2: 'Click **Actions** on the transfer\'s row.',
              4: 'Check the print option, print date and signatories, then click **Preview**.', 5: 'Check the preview and click **Print Certificate**.', 6: 'Click **Close**.',
              7: '>The new certificates (one for the transferee and, for a partial transfer, a balance certificate for the transferor) are printed and the transfer goes to the 1st Level Approver.' } }] },
        ] },
        { title: 'Certificate replacement', intro: ['A replacement gives a stockholder a new certificate for one that was lost, damaged or mutilated. The shares stay the same; the old certificate is cancelled.',
          'The new certificate takes the next certificate number of the company and stock type, in the same sequence as the other certificates (e.g. after certificate 5 it is 6). It is printed like any other certificate, without a replacement remark.'], sections: [
          { title: 'Request a replacement', who: 'User', content: [{ type: 'steps', id: '13-rep-add' }] },
          { title: 'Print the replacement certificate', who: 'User', content: [{ type: 'steps', id: '13-rep-print' }] },
          { title: 'View the replacement audit log', who: 'All users', content: [{ type: 'steps', id: '13-rep-audit' }] },
        ] },
        { title: 'Voiding', intro: ['Voiding cancels a posted certificate (or transaction). A voiding request needs the 1st and the 2nd Level Approver.'], sections: [
          { title: 'Request voiding', who: 'User', content: [{ type: 'steps', id: '14-void-add' }] },
        ] },
        { title: 'Redemption', intro: ['A redemption records the company buying back redeemable shares from a stockholder, at a price per share. Reissuable redemptions put the shares into the company\'s treasury.'], sections: [
          { title: 'Prepare a redemption', who: 'User', content: [{ type: 'steps', id: '15-red-add' }] },
          { title: 'Submit the redemption for approval', who: 'User', content: [{ type: 'steps', id: '15-red-submit' }] },
        ] },
        { title: 'Company amendment', intro: ['An amendment changes the company record after the SEC has approved it: company name, address, authorized shares and other details. The supporting documents are attached to it.'], sections: [
          { title: 'Add an amendment', who: 'User', content: [{ type: 'steps', id: '16-amd-add' }] },
          { title: 'Amendment history', who: 'All users', content: [{ type: 'steps', id: '16-amd-history' }] },
        ] },
        { title: 'Reprints and transaction printouts', sections: [
          { title: 'Reprint a certificate', who: 'User', content: [{ type: 'steps', id: '18-reprint' }] },
          { title: 'Print a transaction or download it as PDF', who: 'All users', content: [{ type: 'steps', id: '19-print-tx' }] },
        ] },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part IV', title: 'Approval and posting',
      intro: ['What the approvers do: review the requests waiting for them, approve, return or reject them, and post what is approved.'],
      chapters: [
        { title: 'Approvals', sections: [
          { title: 'The Approvals page', who: '1st and 2nd Level Approver', content: [{ type: 'steps', id: '10-approvals' }] },
          { title: 'Approve a transaction', who: '1st Level Approver', content: [
            { type: 'steps', id: '10-approve', fields: { 2: ['Comments (optional for approval)'] },
              rename: { 0: 'Click **Approvals** in the side menu.', 1: 'Find the transaction (use the type buttons to narrow the list) and click **Review →**. The review window shows the transaction, its documents and its approval trail.', 3: 'Click **Endorse** (or **Approve**).' } },
            { type: 'note', text: 'You cannot approve a transaction you prepared yourself.' },
          ] },
          { title: 'Return a transaction for correction', who: '1st or 2nd Level Approver', content: [
            'Return a transaction when something must be corrected. Reject it when it must not go ahead at all (Reject works the same way, with **Reject**).',
            { type: 'steps', id: '10-return', fields: { 3: ['Remarks (required)'] },
              rename: { 0: 'Click **Approvals** in the side menu.', 1: 'Click **Review →** on the transaction.', 2: 'Click **Return to encoder**.', 4: 'Click **Confirm return**. The encoder is notified with your remarks.' } },
          ] },
          { title: 'Correct and resubmit a returned transaction', who: 'User', content: [
            { type: 'steps', id: '10-resubmit', fields: { 5: ['Remarks (or the field to correct)'] },
              rename: { 1: 'On the Transactions page, open the **Companies** tab ...', 2: '... and the list of the transaction\'s type.', 3: 'Click **Actions** on the returned transaction.', 6: 'Correct what the approver asked for and click **Save**.', 9: 'Click **Resubmit for Approval**.' } },
          ] },
          { title: 'Final (2nd level) approval', who: '2nd Level Approver', content: [{ type: 'steps', id: '10-final' }] },
        ] },
        { title: 'Posting', intro: ['Posting makes an approved transaction final: the shares are moved in the company share records and the certificates become official. Only the 1st Level Approver posts.'], sections: [
          { title: 'Post a transaction', who: '1st Level Approver', content: [
            { type: 'steps', id: '11-post', drop: [0, 1], rename: { 2: 'On the Transactions page, open the **Companies** tab ...', 3: '... and the list of the transaction\'s type (here Direct issue).', 4: 'Click **Actions** on the approved transaction.', 5: 'Select **Post Transaction** and confirm.' } },
            'Replacements, redemptions and transfers are posted from the transaction\'s own page (click its reference no.) with **Post** / **Mark printed**, or for transfers several at once (next section).',
          ] },
          { title: 'Post several transfers at once (batch posting)', who: '1st Level Approver', content: [{ type: 'steps', id: '11-batch', rename: { 2: 'Click **Post Batch (n)** above the list.', 4: 'Check the certificate numbers against the printed certificates and tick **I confirm the printed certificates match the numbers in the table.**', 5: 'Click **Post n Transaction(s)**.' } }] },
        ] },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part V', title: 'Inquiry and reports',
      intro: ['Look up the history of a certificate or of a company\'s transactions, and produce the stock and transfer reports. These pages only read data.'],
      chapters: [
        { title: 'Inquiry', sections: [
          { title: 'Transaction history', who: 'All users', content: [{ type: 'steps', id: '20-tx-history' }] },
          { title: 'Stock certificate history', who: 'All users', content: [{ type: 'steps', id: '20-cert-history' }] },
        ] },
        { title: 'Reports', intro: ['Every report works the same way: choose the parameters (company, stock type, dates ...), click **Search** (or Generate), then **Print** for a PDF or **Export CSV** for a spreadsheet. The procedure is shown in full for the first report; the others list their parameters.'], sections: 'REPORTS' },
        { title: 'Activity audit trail', sections: [
          { title: 'Search the audit trail', who: 'All users', content: [{ type: 'steps', id: '22-audit' }] },
        ] },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part VI', title: 'Administration (Settings)',
      intro: ['Settings holds the users and roles, the stock types and the certificate numbering. Users and roles are managed by the Admin.'],
      chapters: [
        { title: 'Users', sections: [
          { title: 'Add a user', who: 'Admin', content: [{ type: 'steps', id: '23-user-add' }] },
          { title: 'Change a user\'s roles', who: 'Admin', content: [{ type: 'steps', id: '23-user-edit' }] },
          { title: 'Deactivate or activate a user', who: 'Admin', content: [{ type: 'steps', id: '23-user-deactivate' }] },
        ] },
        { title: 'Roles', sections: [
          { title: 'View what a role can do', who: 'Admin', content: [{ type: 'steps', id: '24-role-view' }] },
          { title: 'Add a custom role', who: 'Admin', content: [{ type: 'steps', id: '24-role-add' }] },
        ] },
        { title: 'Stock types', sections: [
          { title: 'Add a stock type', who: 'Admin', content: [{ type: 'steps', id: '25-stock-type' }] },
        ] },
        { title: 'Certificate numbering', sections: [
          { title: 'View the certificate numbering', who: 'All users', content: [{ type: 'steps', id: '26-numbering' }] },
        ] },
      ],
    },

    // =====================================================================================================================
    {
      label: 'Part VII', title: 'Roles and reference',
      intro: ['Which role does what, the rules for custom roles, and answers to common questions.'],
      chapters: 'ROLES',
    },
  ],
};
