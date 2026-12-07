import Foundation

@MainActor
final class AccountsViewModel: ObservableObject {
    @Published private(set) var accounts: [Account] = []
    private let service: AccountsService

    init(service: AccountsService = AccountsAPI()) {
        self.service = service
    }

    func load() async {
        accounts = (try? await service.fetchAccounts()) ?? []
    }
}
