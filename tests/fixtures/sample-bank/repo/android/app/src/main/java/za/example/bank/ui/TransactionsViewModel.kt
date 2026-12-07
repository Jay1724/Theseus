package za.example.bank.ui

import za.example.bank.data.TransactionsRepository

class TransactionsViewModel(private val repository: TransactionsRepository) {
    fun recent(accountNo: String): List<String> {
        return repository.recent(accountNo)
    }
}
