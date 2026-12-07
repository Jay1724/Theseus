import SwiftUI

struct AccountsView: View {
    @StateObject private var model = AccountsViewModel()

    var body: some View {
        List(model.accounts, id: \.id) { account in
            Text(account.name)
        }
        .task { await model.load() }
    }
}
