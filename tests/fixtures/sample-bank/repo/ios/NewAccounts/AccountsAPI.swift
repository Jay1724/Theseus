import Foundation

struct Account: Decodable {
    let id: String
    let name: String
    let balance: Decimal
}

protocol AccountsService {
    func fetchAccounts() async throws -> [Account]
}

struct AccountsAPI: AccountsService {
    func fetchAccounts() async throws -> [Account] {
        let url = URL(string: "https://api.example-bank.test/v1/accounts")!
        let (data, _) = try await URLSession.shared.data(from: url)
        return try JSONDecoder().decode([Account].self, from: data)
    }
}
