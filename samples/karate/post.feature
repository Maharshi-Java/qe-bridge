Feature: Create demo items
  Scenario: Create an item
    Given url 'https://demo.invalid/items'
    And request
      """
      { "name": "sample" }
      """
    When method post
    Then status 201
